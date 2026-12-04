import { TaskIds } from '../task-ids.ts'
import { trustWorktree } from '../trust.ts'
import { accountEnv, baseKind, isClaude } from '../cli-accounts.ts'
import { hostRulesPrompt, hostRulesText } from '../context-files.ts'
import { cleanFlags, flagWords } from '../flags.ts'
import { dropped, missing, retrying, startDelays } from '../herdr.ts'
// The tasks engine. A task is added by a coordinator and at once gets one agent, in its own git worktree and branch
// from main. The coordinator's brief is the agent's first message and decides everything else (wait for a go, plan
// first, ask a reviewer, merge or wait for a yes). Its status comes from that agent alone: working, waiting on you, To
// do (it waits for a go: shepherdr todo), ready (shepherdr ready) or done (shepherdr merge, or closed with nothing to
// merge: shepherdr task close, or shepherdr ready on a branch with no changes). A task may also be queued after other
// tasks (--after): it has no agent, worktree or herdr space until they are done and the machine has room, when its
// agent starts on the brief and the go. On a GitHub repo gh is
// logged in to, its work goes through a pull request: shepherdr pr pushes its branch and opens one (a draft until it
// reports done), shepherdr checks waits for GitHub's checks, and shepherdr merge squash-merges it on GitHub at the
// commit this machine has, then brings main here up to date. Anywhere else it is squash-merged here.
import { existsSync, statSync } from '../mfs.ts'
import { pruneInbox } from '../inbox.ts'
import { agentEnv, BOX } from '../box.ts'
import { clearTaskTmp, sweepTaskTmp, taskTmpDir } from '../task-tmp.ts'
import { basename, join } from 'node:path'
import {
  ROW_MAX,
  STATUS_CADENCE_MIN,
  STATUS_MAX,
  TITLE_MAX,
  type LimitsQueue,
  type Question,
  type QueueTask,
  type Report,
  type Task,
  type TaskRun,
  type TaskStatus,
  type UpdateCard,
} from '../../../shared/types.ts'
import { BACKUP_KEYS, type WaitingKind } from '../../../shared/apply-waiting.ts'
import { NO_MODELS, UNAVAILABLE } from '../../../shared/model-caps.ts'
import { keptFor, keptLevelWords, mayRun } from '../../../shared/kept-models.ts'
import { clockWords, startsLine } from '../../../shared/when.ts'
import { Emitter } from '../../source.ts'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import { home, readJson, readOnly, writeJson } from '../../store.ts'
import { ROOT } from '../../root.ts'
import { has } from '../../plugins.ts'
import { killGroup, processes } from '../../procs.ts'
import { browserEnv } from '../browser.ts'
import { hidden, ROUTING_FAILURE, type Agents, type Spec } from '../agents.ts'
import { launchesAgents, refusedLaunch } from '../launch-policy.ts'
import { fromAgentLine } from '../chatlines.ts'
import type { Chats } from '../chats.ts'
import { HOST, placeId, type Places, type Space } from '../places.ts'
import {
  type BaseMoved,
  baseMovedCard,
  baseMovedLine,
  privatePrompt,
  freshLine,
  goLine,
  handOverLine,
  backupKeptLine,
  backupCardWords,
  wentBackCardWords,
  movedCardWords,
  restartLine,
  type BackWhy,
  type PriorityMove,
  resumedLine,
  settingsBlock,
  queuedLine,
  rebriefBlock,
  rebriefReviewer,
  briefMustFix,
  briefReview,
  priorityChangedLine,
  reviewerChangedLine,
  reviewerLine,
  splitBrief,
  taskFirst,
  taskPrompt,
  reviewerWords,
  reviewRunLine,
} from '../prompts.ts'
import { earlierRound, focusWords, lastReviewedOf, reviewerPromptPath, writeReviewerPrompt } from '../reviewer-prompt.ts'
import { inMins, type Retry } from '../retry.ts'
import { pastTimes } from '../estimates.ts'
import { backupModelOf, chainPairs, CLI_NAME, kindOf, type Settings } from '../settings.ts'
import { levelPairs, type LevelRole } from '../../../shared/priority-keys.ts'
import { excludedKey, findModel, knowsModels, noModelsKey } from '../models.ts'
import { andWords, keyOf, providerName } from '../models-summary.ts'
import { type EvalReviewerRun, type EvalLedger, type EvalTaskRecord, gateCounts } from '../eval-ledger.ts'
import { comparePlace, placeOrder } from '../../../shared/space-order.ts'
import { firstInLine, PRIORITY_LEVELS, PRIORITY_LOG_MAX, priorityLevelOf, raisedLevelOf, type PriorityChange, type PriorityLevel, type RaisedLevel } from '../../../shared/priority.ts'
import { allBlocked, blockedOnly, blockedWords, canTakeOver, capWords, choose, quotaWords, waitShort, waitWhy, waitWords, type Blocked, type Choice, type Option, type Run } from './choose.ts'
import type { QuotaHold, SwitchLast } from '../quota-switch.ts'
import { chainWords, fitHarness, harnessWords, recentChat, sameHarness } from '../restart.ts'
import { modelKey, type UsageLedger } from '../usage-ledger.ts'
import * as G from './git.ts'
import { MergeRunner, ghNow, trainLog, type MergeHost } from './merge.ts'
import { groupId, halves, rideBlock, type Bisect } from './train-bisect.ts'
import { gateName, GateLedger, type GateEnd, type GateWho } from './gate-log.ts'
import type { Hold } from './line-hold.ts'
import { LINE_HOLD_WAIT_MAX } from '../../../shared/line-wait.ts'
import { Worktrees, type HerdrSpaces, type Made } from './worktrees.ts'
import { resolveTakenPr, takenPrRecord, type TakenPr, type TakenPrRecord } from './taken-pr.ts'

export interface TaskRec {
  id: string
  n: number
  project: string
  title: string
  desc: string
  by: string
  /** Exact coordinator chat that requested this task, when known. */
  requester?: string
  created: number
  updated: number
  branch?: string
  worktree?: string
  base?: string
  /** its pull request on GitHub, once one is open; a taken one (--pr) keeps its head branch and repo so ready follows it */
  pr?: TakenPrRecord
  /** the commit Shepherdr last pushed to its branch on GitHub, and when: checks a push starts take a moment to show */
  pushed?: { sha: string; at: number }
  /** what its agent knows of its pull request, so news is told once: comments from before `since` (when it first
   *  reported done) and those in `seen` (by id), and the checks that failed at a commit (`failed`) */
  watch?: { since: string; seen?: string[]; failed?: string }
  /** the agent's own words when it reported done */
  said?: string
  /** its facts line (PR, commit, checks, review, not proven), apart from the summary */
  facts?: string
  /** the agent ran shepherdr ready and nothing was asked of it since */
  reported?: boolean
  /** on its way into main since it was reported ready: merging, GitHub's checks, a rebase (Merging) */
  landing?: Landing
  merged?: boolean
  /** the commit its squash merge made on its base: what its branch is checked against when it is put away */
  squash?: string
  /** done with nothing merged (shepherdr task close, or done with no changes): Done all the same */
  closed?: boolean
  /** when it was merged or closed; tasks from before it was kept fall back to their last update */
  doneAt?: number
  /** when someone last wrote to its chat beyond the brief: moves the stuck-agent grace for a Done task */
  spokenAt?: number
  /** when its agent first reported done: how long tasks take, for agents' guesses of their time left (estimates.ts) */
  reportedAt?: number
  /** its place was put away once done: agent, space, worktree and branch (what lost nothing) */
  cleaned?: boolean
  /** what putting it away kept, and why ("~/x (uncommitted changes)") */
  kept?: string[]
  /** when its kept work was first recorded: the clock for the weekly reminder and tasks.keptExpiry */
  keptAt?: number
  /** when the weekly reminder naming this task's kept work was last sent */
  keptNotifiedAt?: number
  /** starting it went wrong */
  trouble?: string
  plan?: string[]
  /** its agent waits for a go (shepherdr todo); anything written to it clears it */
  todo?: boolean
  /** queued: the tasks it waits for ("SHE-12", or "vm-str:SHE-12" on another machine); cleared by the go Shepherdr
   *  sends once they are all done, or by anything written to it */
  after?: string[]
  /** starts by itself at a time (`task add --at`/`--in`, or `task queue <id> --at`): when, in the time zone Settings
   *  sets. A task added for a time has no agent yet, and takes its Settings when it starts, not when it was added */
  scheduled?: Scheduled
  /** the go sent to its agent, until the agent is seen at work: a restart in between sends it again */
  going?: string
  /** held by Shepherdr until this machine has room for it (Settings → the machine's limits): why it waits (all its
   *  slots are taken, or the machine is too loaded) and since when. go: the message its agent gets then, and why it
   *  starts (none: it has no agent yet, and starts then on its brief). Anything you write to it lets it go at once */
  held?: { why: HeldWhy; since: number; go?: string; goWhy?: string; plain?: boolean; takeover?: { why: string; step: number; lasting?: boolean; holdUntil?: number } }
  /** a start, not a cut-off, put it on a backup of its chain: its primary was at its cap (or out), and this is that backup
   *  (its place in the chain). The way back moves it to its primary once idle and the primary has room (source.ts backFromCap) */
  onBackup?: { step: number; kind: string; at: number }
  /** shepherdr task stop closed its agent and space; writing to it again clears it */
  stopped?: boolean
  /** the words of a start that never became a turn (start.ts), kept so a restart still knows which trouble a turn, or a
   *  word, clears: another trouble that replaced it stays */
  startTrouble?: string
  /** the status coordinators were last told, so each change is told once */
  told?: TaskStatus
  /** the state last posted as a card (waiting on you, or done), so each is posted once */
  posted?: string
  /** when it was archived: out of every list and count, its record and chat kept (search and Archived show it) */
  archived?: number
  /** when it was last brought back: a Done task is archived again only that long after */
  unarchived?: number
  /** paused from the screen or task pause: 'sent' until its agent is seen stopped, then 'idle'. Seen at work again
   *  after that (work it left running in the background woke it), it is no longer paused: it works, and shows so */
  paused?: 'sent' | 'idle'
  /** when it was pinned: it shows in the Pinned group at the top of its lists; archiving or deleting it drops the pin */
  pinned?: number
  /** the CLI, model and effort its agent first starts with: from Settings, or task add's flags */
  agent?: Harness
  /** task add's --agent, --model or --effort chose `agent`, not Settings: counted apart when Settings' task agent is
   *  applied to the waiting tasks (retuneWaiting); a worker picked later (Start with…) clears it */
  chosen?: true
  /** the coordinator set this task's own extra flags with --flags/--set flags= (SHEP-266): they survive a restart on
   *  the same CLI, unlike a space row's, which a restart re-reads from Settings */
  flagsChosen?: true
  /** the CLI, model and effort its brief says reviews its change: from Settings, or task add's --reviewer flags */
  reviewer?: Harness
  /** task add's --reviewer flags chose `reviewer`, not Settings: counted apart when Settings' reviewer is applied to the
   *  waiting tasks (retuneReviewers); a reviewer picked later clears it */
  reviewerChosen?: true
  /** the model keys the human chose for this task's agent or reviewer itself (Start with…, task add, by the human) although
   *  models.minPriority keeps them from its priority: they run on them, with a warning, and the rule does not stop them */
  keptOk?: string[]
  /** Settings' reviewer changed while the task waited, and its agent already has its brief: the line its agent hears
   *  with its go, or with the first message that reaches it (takeNote) */
  reviewerNote?: string
  /** the coordinator's --set for this task, kept as it was given: the backup values this one task keeps for itself
   *  (task.fallback, backup.model, backup.effort) are read from here before its space's (cantGoOn) */
  set?: Record<string, string>
  /** shepherdr merge waits for GitHub's checks, as its brief's Settings block said when it was added (Settings, or
   *  task add --set); none: a task from before, which follows Settings as they are now */
  waitChecks?: boolean
  /** the review rounds its brief's Settings block said when it was added (Settings, or task add --set); none: a task
   *  from before, which follows its space's Settings as they are now */
  rounds?: number
  /** review rounds its agent has counted (shepherdr review): what the brief's at most so many are kept by. Rebase
   *  rounds are counted here too (so round numbers stay unique), but rebaseReviews takes them out of the cap */
  reviews?: number
  /** of the rounds above, how many were short reviews of a rebase delta: not counted against the brief's rounds */
  rebaseReviews?: number
  /** of the rounds above, how many were given back because their reviewer reviewed nothing (it errored, was cut off or
   *  wrote nothing): not counted against the brief's rounds either, at most LOST_ROUNDS_MAX per task (reviewFailed) */
  lostReviews?: number
  /** the own-diff lines a rebase review is about, kept so a round that waited for a reviewer keeps its focus */
  reviewDelta?: string[]
  /** its agent asked for a round while every reviewer of its chain was full or out, and was told to end its turn: the
   *  round is counted and its reviewer named once one is free (retryReviews); cleared when its step is over */
  reviewWait?: { since: number; rebase?: true }
  /** rounds its coordinator added past those (shepherdr task review-more): one at most, and never by its own agent */
  reviewsAdded?: number
  /** a review round was counted on this task: its final commit must carry a recorded review before ready or merge.
   *  Tasks from before this rule never counted one here, and are left as they were */
  reviewGate?: true
  /** each round recorded on the commit it reviewed (shepherdr review --done): the commit, round and reviewer */
  reviewed?: Reviewed[]
  /** every review round was used and ready or merge took its final commit unreviewed (reviewGate): the words Shepherdr
   *  adds to its Facts, whatever its agent wrote there, for as long as that commit stays unreviewed */
  unreviewed?: Unreviewed
  /** the newest round counted, kept past its lease (a restart, or REVIEW_TIMEOUT): `--done` still records the commit it
   *  reviewed, so a whole round of a task's own allowance is never lost to a lease ending first. Its commit is the
   *  branch's HEAD when the round was counted: what the reviewer was sent to read, not what came after it */
  reviewLast?: { round: number; reviewer: Harness; since: number; commit?: string; rebase?: true; lost?: true }
  /** what its agent last said of its own progress (shepherdr status): kept while it works or waits on you */
  report?: Reported
  /** its backup agent took over once its agent couldn't go on (retry.ts): from which CLI, to which, and why */
  tookOver?: { from: string; to: string; why: string; at: number; step?: number; blocked?: boolean }
  /** a takeover on its way (cantGoOn): why its agent couldn't go on, whether that lasts, and its takeover before this one.
   *  Kept until the backup is up or the takeover failed: a restart of Shepherdr in between finds it, and takes it again
   *  (resumeTakeovers) */
  handover?: { why: string; lasting: boolean; holdUntil?: number; prior?: TaskRec['tookOver']; at: number }
  /** why its last merge stopped, in words its row shows until the next one starts: the gate's refusal with its last
   *  line ("Refused by the gate: …") */
  mergeStop?: string
  /** its merge gate's run, detached so that a restart of Shepherdr doesn't stop it (startGate): found again then */
  gateRun?: GateRun
  /** merged with this task's merge train, on its gate run (train) */
  train?: string
  /** a member of a merge train its gate refused that is left over by itself: its next merge goes alone, on its own gate,
   *  before it rides or heads a train again (alone); cleared once that lone gate ran to its end (passed, refused or timed
   *  out). A turn a restart or a kill cut short never gated, so it keeps the mark and goes alone on its next merge */
  alone?: true
  /** a member of a merge train its gate refused, while the fault is searched by halves: the group the refusal made and
   *  whether its half is known to hold the fault (bisect); it rides only with its group, in its own state, until its
   *  gate passed or refused it alone. Cleared when it merges or when its lone gate ran to its end, as `alone` is */
  bisect?: Bisect
  /** first in line (start now, or a coordinator's priority mark for a fix of a red main): it goes ahead of the other
   *  held tasks and past the machine's load, pressure and spacing, never past its slots (room, release) */
  priority?: true
  /** its priority when it is not normal (shepherdr task priority <id> high|critical, task add --priority=high): absent
   *  means normal, and `normal` is never written. Read through priorityLevelOf, which takes anything else for normal.
   *  Critical is first in line as well (firstInLine); a level never touches `priority`, which an older release reads */
  priorityLevel?: RaisedLevel
  /** the changes of its level, newest last, at most PRIORITY_LOG_MAX: when, who, from, to and the reason given */
  priorityLog?: PriorityChange[]
  /** its priority was raised while its agent runs on something else than that priority's own primary: the agent moves there
   *  at a safe point (source.ts moveByPriority: idle, nothing running in the background, no question, no review round or
   *  merge under way, room under the caps), or at once with `task priority <id> <level> --now`. Kept so a restart of
   *  Shepherdr still moves it. `level` is the priority it was raised to (a marker that names another is stale), `by` and
   *  `why` what the agent is told and the card says. It goes when the agent moved, the priority changes again, the task is
   *  done, or the agent already runs there (levelMoveTarget) */
  levelMove?: { level: RaisedLevel; at: number; by?: string; why?: string }
  /** started now (or Start with…) on a worker of the human's choosing while its agent's record, waiting in its worktree
   *  or gone from it, was on another: its go restarts it on this first (go), and its start is judged on it (taskChain) */
  switchTo?: Harness
  /** coordinators were told it stalled: its last sign of life then (`life`), and the report (by its time) it ran far
   *  past (`over`); each is told once, until it shows life again or reports anew */
  stalled?: { life?: number; over?: number }
}

/**
 * A task that starts by itself at a time (`task add --at "tomorrow 9:00"`, `--in 6h`, or `task queue <id> --at`): when,
 * and — for one added for a time — the brief as it was written, before Shepherdr's Settings block. Its agent, reviewer
 * and the Settings the block says are read when it starts, so a setting changed meanwhile still counts.
 */
export interface Scheduled {
  at: number
  /** the brief's own words; none for a task scheduled after it was added, whose brief is already whole */
  desc?: string
  /** the coordinator's --set for this task, applied when it starts */
  set?: Record<string, string>
  /** it was added --later: once its time comes its agent reads the brief and waits for a go */
  later?: boolean
  /** the CLI, model and effort the coordinator chose for it when it was added */
  agent?: Partial<Harness>
  reviewer?: Partial<Harness>
  /** its own extra launch flags, checked at add time against the CLI it will run */
  flags?: string[]
  /** its priority when it is not normal, as the task record has it: read again when the task starts (materialize) */
  priorityLevel?: RaisedLevel
}

/**
 * A ready task on its way into main, from the first shepherdr merge until it is merged or back at work: what it waits
 * for (GitHub's checks, its agent's rebase, the merge itself), since when, and when the checks should be through (ms).
 */
export interface Landing {
  /** queue: in line behind another merge into its repo (behind: that task; gate: its space has a merge gate) */
  step: 'checks' | 'rebase' | 'merge' | 'gate' | 'queue'
  /** checks: GitHub reported none while the repo's workflows could still run on the pull request, so why wait */
  why?: string
  behind?: string
  gate?: boolean
  /** queue: it goes in with this task's merge train, on that one's gate run (train) */
  train?: string
  /** gate: the merges its run is for, this one's included, when it gates a train */
  cars?: number
  /** merge: its pre-flight (merge.preflight) is running, before the merge takes its place in line */
  pre?: true
  at: number
  due?: number
  /** its agent, at rest with the checks through, was told to merge once */
  nudged?: boolean
}

/** a landing task's line: "Checks running · ~3m", "Rebasing on main", "Merging" */
export function landingLine(l: Landing, base = 'main', now = Date.now()) {
  if (l.step === 'rebase') return `Rebasing on ${base}`
  if (l.step === 'merge') return l.pre ? 'Running the merge pre-flight' : 'Merging'
  if (l.step === 'gate') return l.cars ? `Running the merge gate (a train of ${l.cars})` : 'Running the merge gate'
  if (l.step === 'queue' && l.train) return `Going in with ${l.train}'s merge train`
  if (l.step === 'queue' && !l.behind) return 'Waiting for its turn in line'
  if (l.step === 'queue') return l.gate ? `Waiting for the merge gate (${l.behind}'s runs)` : `Waiting for ${l.behind}'s merge`
  if (l.step === 'checks' && l.why) return l.why
  const left = l.due === undefined ? 0 : Math.ceil((l.due - now) / 60_000)
  return left > 0 ? `Checks running · ~${left}m` : 'Checks running'
}

/** a report as kept: its line, % done and minutes left as said `at` then; `pausedAt` while it waits on you */
export interface Reported {
  msg: string
  progress: number
  left?: number
  at: number
  pausedAt?: number
}

/** how an agent starts: its herdr kind (claude, codex, pi, …), model and effort; nothing for the CLI's own default */
export interface Harness {
  kind: string
  model?: string
  effort?: string
  /** extra launch flags for this CLI, normalized one word each (`--advisor=opus`): a choice is for one CLI, so flags
   *  for another CLI never travel with it (SHEP-266) */
  flags?: string[]
}

/** what retuneWaiting changed (or, a dry run, would change) and what it left alone */
export interface Retune {
  /** waiting tasks whose agent changed to what Settings name for their space */
  changed: number
  /** waiting tasks already on it */
  same: number
  /** waiting tasks that start on Settings at their turn anyway: a scheduled one with no CLI of its own, or one the way
   *  back starts again on what Settings name */
  follow: number
  /** of the changed, those task add's flags chose (not Settings) */
  pinned: number
  /** tasks of the scope already started (working, asking, ready, merging): they keep their agent (a task agent's change) */
  running: number
  /** started tasks whose reviewer changed to what Settings name (a reviewer's change): their next round runs on it */
  started: number
  /** spaces whose own setting keeps its agent (machine scope only), with waiting tasks */
  kept: string[]
  /** the spaces whose waiting tasks changed, with the worker they take and how many */
  spaces: { name: string; on: Harness; changed: number }[]
}

/** the states a task waits to start in (Start with… takes its worker) */
const WAITING: TaskStatus[] = ['queued', 'todo', 'scheduled']

/** what a task runs on once its priority is set (setPriorityLevel): whether it still waits, whether its agent is its own choice
 *  (task add --agent) and so stays, the agent it starts on or keeps and the reviewer its next round names. `unbuilt`: a task
 *  added for a time, which builds its agent, reviewer and brief only when it starts */
export interface LevelRuns {
  waiting: boolean
  unbuilt: boolean
  agentChosen: boolean
  agent?: Harness
  reviewer?: Harness
  /** a task that has started and was raised to a priority with a chain of its own: where its agent moves (levelMoveTarget),
   *  at a safe point or at once with --now. None for a task that waits (it starts there) and for every other change */
  move?: { to: Harness; cross: boolean }
  /** a started task's agent that stays, and why: its own choice (task add), a lowering (which never moves a running agent),
   *  a priority that follows Normal, or an agent that already runs on its priority's primary */
  stays?: 'chosen' | 'lowered' | 'follows' | 'there'
}

/** what a task that waits on you shows instead of its agent's message: a few words on why, never the message itself */
export const NEED = {
  plan: 'Plan to approve',
  permission: 'Asks permission',
  login: 'Signed out',
  question: 'Question for you',
  screen: 'Waiting on its screen',
  reply: 'Waits for your reply',
} as const

/** a CLI's own short error when its login ran out (Claude Code's API errors, its menu): never a reply about logins */
const LOGIN = /^\s*API Error\b.*(authentication_error|oauth token has expired|invalid api key|please run \/login)|^\s*(invalid api key|oauth token has expired)\b.*please run \/login/is
const loginGone = (text = '') => text.length < 400 && LOGIN.test(text)

/** A status line cut to STATUS_MAX characters at a word, so it ends cleanly: no half word, no dangling comma or "and". */
export function fitStatus(text: string) {
  const msg = text.replace(/\s+/g, ' ').trim()
  if (msg.length <= STATUS_MAX) return msg
  let cut = msg.slice(0, STATUS_MAX + 1).replace(/\s+\S*$/, '')
  if (cut.length > STATUS_MAX) return msg.slice(0, STATUS_MAX) // one word longer than the line
  for (let was = ''; was !== cut; ) {
    was = cut
    cut = cut.replace(/[\s,;:.(&+–—-]+$/, '').replace(/\s+(and|or|but|then|to|the|a|an|of|for|with|in|on|at|from|by|into)$/i, '')
  }
  return cut
}

/**
 * The report a task shows: while it works, its minutes left count down from what its agent said, and once the line is
 * past the status cadence its age shows in place of a time left that has run out; while it waits on you, all of it
 * stays as it was. Nothing once its job is over (Ready, Done, To do, Queued).
 */
/** what a task started on a backup by the caps is told after its brief: the same work, on the model it runs now */
const capLine = (on: string) => `Shepherdr started you on ${on}: your own model is at its limit or out, so the first backup with room took the work. The work is the same; carry on with your brief.`

/** the harness a backup starts on: its own model and effort, else the model the task's agent ran on, when its CLI has it */
export function backupHarness(to: { kind: string; model?: string; effort?: string }, own: Harness): Harness {
  return { kind: to.kind, model: to.model ?? (own.model ? findModel(to.kind, own.model)?.id : undefined), effort: to.effort ?? own.effort }
}

// a capped or out harness in words (choose.ts), kept here for the modules that read it from the engine
export { capWords }

export function reportOf(r: Reported | undefined, status: TaskStatus, now = Date.now()): Report | undefined {
  if (!r || (status !== 'work' && status !== 'need')) return undefined
  const spent = ((r.pausedAt ?? now) - r.at) / 60000
  // old once the cadence is past, or once the agent's own estimate has run out (whichever comes first): a line that
  // says "<1m" four minutes after its estimate was up would read as nearly done when it is simply old
  const staleAfter = Math.min(STATUS_CADENCE_MIN, r.left ?? STATUS_CADENCE_MIN)
  return {
    msg: r.msg,
    progress: r.progress,
    eta: r.left === undefined ? undefined : Math.max(0, Math.round(r.left - spent)),
    // the raw inputs the screen counts down on its own clock (PERFC-01): a heartbeat that keeps the revision still
    // moves these words on the screen, while older snapshots keep the numbers above.
    at: r.at,
    ...(r.left === undefined ? {} : { left: r.left }),
    paused: status === 'need' || undefined,
    // Only while working: a task waiting on you keeps its line frozen, and its row says what it asks instead.
    ...(status === 'work' && spent >= staleAfter ? { stale: Math.floor(spent) } : {}),
  }
}

/** a question mark that ends a sentence, not one in code (a?.b) or a path */
const ASKS = /\?(?=[\s"'”’)\]*_]|$)/

/**
 * The question an agent's last words ask you, as a status line: the last sentence that asks in its last paragraph
 * (links and code aside), cut to fit. Nothing when they ask nothing.
 */
export function askOf(text = ''): string | undefined {
  const last =
    text
      .replace(/```[\s\S]*?```/g, '')
      .replace(/\S+:\/\/\S+/g, '')
      .trim()
      .split(/\n\s*\n/)
      .at(-1) ?? ''
  const q = last.split(/\n+|(?<=[.!?])\s+(?=\S)/).findLast((s) => ASKS.test(s.replace(/`[^`]*`/g, '')))
  return q ? fitStatus(q.replace(/^\s*(?:[-*+>]|\d+[.)])\s+/, '').replace(/[*_`]+/g, '')) || undefined : undefined
}

/** finished: merged, or closed with nothing to merge */
export const ended = (t: TaskRec) => !!(t.merged || t.closed)

/** the start a launch hands back for a restart that has to run before the agent starts again (what it answers is not read) */
type Restart = () => Promise<string | void>

/** a task's backup keys as it keeps them itself (task add --set, or a scheduled task's): none when it keeps none */
export function ownBackups(t: TaskRec): Record<string, string> {
  const set = t.scheduled ? { ...t.scheduled.set } : { ...t.set }
  return Object.fromEntries(Object.entries(set).filter(([k]) => BACKUP_KEYS.includes(k)))
}

/** drops a task's own backup keys (its brief's and its other settings stay); a set left empty goes */
export function dropOwnBackups(t: TaskRec) {
  const strip = (set: Record<string, string> | undefined) => {
    if (!set) return undefined
    const rest = Object.fromEntries(Object.entries(set).filter(([k]) => !BACKUP_KEYS.includes(k)))
    return Object.keys(rest).length ? rest : undefined
  }
  const set = strip(t.set)
  if (set) t.set = set
  else delete t.set
  if (t.scheduled) {
    const left = strip(t.scheduled.set)
    if (left) t.scheduled.set = left
    else delete t.scheduled.set
  }
}

/** a waiting-task answer in words, by the kind of change it came from (the command line, a profile's line) */
export function waitingLine(kind: WaitingKind | undefined, r: Retune) {
  return kind === 'reviewer' ? reviewRetuneLine(r) : kind === 'backup' ? retuneBackupLine(r) : retuneLine(r)
}

/** a retuneBackups result in words, as the command line says it */
export function retuneBackupLine(r: Retune) {
  const n = (k: number, one: string) => `${k} ${k === 1 ? one : `${one}s`}`
  const where = r.spaces.length === 1 ? `in ${r.spaces[0]!.name}` : `in ${r.spaces.length} spaces`
  const bits = [
    r.changed
      ? `${n(r.changed, 'waiting task')} ${where} ${r.changed === 1 ? 'has' : 'have'} backups of ${r.changed === 1 ? 'its' : 'their'} own from task add and ${r.changed === 1 ? 'takes' : 'take'} what Settings name`
      : r.follow
        ? ''
        : 'no waiting task changes',
    r.follow ? `${n(r.follow, 'waiting task')} ${r.follow === 1 ? 'reads' : 'read'} Settings' backups at ${r.follow === 1 ? 'its' : 'their'} turn anyway` : '',
    r.same ? `${r.same} already on Settings' backups` : '',
    r.kept.length ? `${r.kept.join(', ')} ${r.kept.length === 1 ? 'keeps' : 'keep'} its own setting` : '',
  ]
  return `${bits.filter(Boolean).join('; ')}.`
}

/** a retuneWaiting result in words, as the command line says it */
export function retuneLine(r: Retune) {
  const n = (k: number, one: string) => `${k} ${k === 1 ? one : `${one}s`}`
  const to = r.spaces.map((s) => `${s.name} on ${harnessWords(fitHarness(s.on))}`)
  const start =
    r.spaces.length === 1
      ? `${n(r.changed, 'waiting task')} in ${r.spaces[0].name} will start on ${harnessWords(fitHarness(r.spaces[0].on))} when ${r.changed === 1 ? 'its' : 'their'} turn comes`
      : `${n(r.changed, 'waiting task')} in ${r.spaces.length} spaces will start on what Settings name for each (${to.join('; ')})`
  const bits = [
    r.changed ? start : 'no waiting task changes',
    r.pinned ? `${r.pinned} of them had a worker of its own from task add, and changes too` : '',
    r.same ? `${r.same} already on it` : '',
    r.follow ? `${r.follow} start on Settings at their turn anyway` : '',
    r.running ? `${n(r.running, 'running task')} keep${r.running === 1 ? 's' : ''} its agent` : '',
    r.kept.length ? `${r.kept.join(', ')} keep${r.kept.length === 1 ? 's' : ''} its own setting` : '',
  ]
  return `${bits.filter(Boolean).join('; ')}.`
}

/** a retuneReviewers result in words, as the command line says it */
export function reviewRetuneLine(r: Retune) {
  const n = (k: number, one: string) => `${k} ${k === 1 ? one : `${one}s`}`
  const by = r.spaces.map((s) => `${s.name} by ${harnessWords(fitHarness(s.on))}`)
  const reviewed =
    r.spaces.length === 1
      ? `${n(r.changed, 'waiting task')} in ${r.spaces[0].name} ${r.changed === 1 ? 'is' : 'are'} reviewed by ${harnessWords(fitHarness(r.spaces[0].on))} when ${r.changed === 1 ? 'its' : 'their'} turn comes`
      : `${n(r.changed, 'waiting task')} in ${r.spaces.length} spaces ${r.changed === 1 ? 'is' : 'are'} reviewed by what Settings name for each (${by.join('; ')})`
  const from =
    r.spaces.length === 1
      ? `${n(r.started, 'started task')} in ${r.spaces[0].name} ${r.started === 1 ? 'is' : 'are'} reviewed by ${harnessWords(fitHarness(r.spaces[0].on))} from ${r.started === 1 ? 'its' : 'their'} next review round`
      : `${n(r.started, 'started task')} ${r.started === 1 ? 'is' : 'are'} reviewed by what Settings name for its space from ${r.started === 1 ? 'its' : 'their'} next review round`
  const bits = [
    r.changed ? reviewed : r.started ? '' : 'no task changes',
    r.started ? from : '',
    r.pinned ? `${r.pinned} of them had a reviewer of its own from task add, and changes too` : '',
    r.same ? `${r.same} already on it` : '',
    r.follow ? `${r.follow} take${r.follow === 1 ? 's' : ''} Settings' reviewer at ${r.follow === 1 ? 'its' : 'their'} turn anyway` : '',
    r.kept.length ? `${r.kept.join(', ')} keep${r.kept.length === 1 ? 's' : ''} its own setting` : '',
  ]
  return `${bits.filter(Boolean).join('; ')}.`
}

const STATE: Record<TaskStatus, string> = { need: 'Needs you', ready: 'Ready', merging: 'Merging', work: 'Working', scheduled: 'Scheduled', queued: 'Queued', todo: 'To do', done: 'Done' }

/** one of the tasks a queued task waits for, as it stands: done, still open, ended without being done, gone, or on a
 *  machine that can't be reached right now */
type DepState = 'done' | 'open' | 'stopped' | 'failed' | 'gone' | 'away'

/** another machine's task, as it last showed itself: 'away' while that machine can't be reached, 'unknown' for a
 *  machine this one doesn't know, nothing when that machine has no such task */
export type PeerTask = (machine: string, id: string) => Task | 'away' | 'unknown' | undefined

/** "vm-str:SHE-12" is another machine's task; this machine's own name leads to its own */
const splitRef = (ref: string): [string | undefined, string] => {
  const i = ref.indexOf(':')
  if (i < 0) return [undefined, ref]
  const machine = ref.slice(0, i).toLowerCase()
  return [machine === HOST.toLowerCase() ? undefined : machine, ref.slice(i + 1)]
}

/** while load decides, held tasks start one at a time this far apart, so each one shows in the load first */
/** a waiting task whose agent replied more than this since its brief may have begun: task park leaves it as it is */
const PARK_REPLIES = 4
/** how long a space's merge gate may run (engine.gate) before it is stopped and the merge refused */
export const GATE_TIMEOUT = 45 * 60_000
/** how long a space's pre-flight (merge.preflight) may run before it is stopped and counts as a failure */
export const PREFLIGHT_TIMEOUT = 5 * 60_000
/** the most pre-flight runs one merge train's turn may make, the stack's own and the probes that look for the car that fails */
export const PREFLIGHT_TRAIN_RUNS = 12
/** what an agent is told when the pre-flight refuses its merge: it is a cheap check of what the gate would fail on */
export const PREFLIGHT_AGAIN = "The pre-flight is the merge gate's cheap first look: fix what its lines name, then run shepherdr merge again; the gate runs once it passes."
/** what an agent is told when the gate refuses its merge: the gate is the merge's full check, so none of its own */
export const GATE_AGAIN = "The merge gate is the merge's full check: fix what its lines name, prove the fix with targeted tests, then run shepherdr merge again; no full check of your own first."

/** a merge gate's run: its process group, the files its words and its exit code go to, and the commit it gates (head)
 *  on the base as it was then (tip); who it is for (space, task, the merges of a train) is what its ledger line says, and
 *  is missing from a run an older Shepherdr started */
export type GateRun = { pid: number; log: string; exit: string; at: number; head: string; tip: string } & GateWho

/** a gate's process is gone with no exit code: a restart, or a kill, ended it */
const GATE_GONE = -1

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** the quoting the gate's shell line uses for the paths it writes */
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** whether `timeout` is on PATH now: Bun.which caches its answer, so look again for a run that hides the binary */
const timeoutOnPath = () =>
  (process.env.PATH ?? '').split(':').some((dir) => {
    const path = join(dir, 'timeout')
    try {
      return fs.statSync(path).isFile() && (fs.statSync(path).mode & 0o111) !== 0
    } catch {
      return false
    }
  })

/** the shell line a gate runs: with a `timeout` binary the command has its own hard limit, so it ends even when Shepherdr
 *  never comes back; without one the plain line is the fallback and waitGate's limit is all there is. `timeout` kills
 *  only the shell it starts, so once it ends the whole group it led is killed too: a child the command left running (or
 *  forking sleep) cannot outlive the limit. killGroup() reaches both groups when a run is dropped. Exit 124 is kept for
 *  a timeout, as waitGate returns, and the words and code go to the same files, named for this run alone. */
export function gateCommand(cmd: string, log: string, exit: string, seconds: number, hasTimeout = timeoutOnPath()) {
  const s = Math.max(1, Math.floor(seconds))
  const body = hasTimeout ? `timeout -s KILL ${s} sh -c ${q(cmd)} & t=$!; wait \$t; st=\$?; kill -KILL -\$t 2>/dev/null; [ \"\$st\" -eq 137 ] && st=124; exit \$st` : cmd
  return `(${body}) > ${q(log)} 2>&1; echo $? > ${q(exit)}.tmp && mv ${q(exit)}.tmp ${q(exit)}`
}

/** a merge gate's command, in a session of its own (detached): a restart of Shepherdr, which ends its own process group,
 *  leaves it running, and the Shepherdr that comes back reads its words and exit code from their files. The files are
 *  named for this run (its task, its start and a random part): a stale run of the same task, still going after a newer
 *  one began, writes its exit code to its own files, never over the newer run's. `limitMs` is the hard limit inside the
 *  command itself; `hasTimeout` is a seam for the fallback where no `timeout` binary exists. */
export function startGate(
  cmd: string,
  wt: string,
  env: Record<string, string>,
  dir: string,
  id: string,
  at: { head: string; tip: string } & GateWho,
  limitMs = GATE_TIMEOUT,
  hasTimeout = timeoutOnPath(),
): GateRun {
  fs.mkdirSync(dir, { recursive: true })
  const start = Date.now()
  const name = gateName(at.space, id, start, randomUUID().slice(0, 8), at.kind)
  const log = join(dir, `${name}.log`)
  const exit = join(dir, `${name}.exit`)
  for (const f of [log, exit]) fs.rmSync(f, { force: true })
  const line = gateCommand(cmd, log, exit, Math.max(1, Math.ceil(limitMs / 1000)), hasTimeout)
  const c = spawn('/bin/sh', ['-c', line], { cwd: wt, env: { ...process.env, ...env }, detached: true, stdio: 'ignore' })
  c.unref()
  const run: GateRun = { pid: c.pid ?? 0, log, exit, at: start, task: id, ...at }
  shellEnd.set(run, '')
  c.on('exit', (code, signal) => shellEnd.set(run, signal ? `was killed by ${signal}` : `exited with status ${code}`))
  c.on('error', (e) => shellEnd.set(run, `could not start (${e.message})`))
  return run
}

/** how a run's shell ended, once its `exit` event came ('' until then): kept beside the run (never in its record in
 *  tasks.json: a run a restart finds has no entry), and read only when the run is judged gone, to say what ended it */
const shellEnd = new WeakMap<GateRun, string>()

/** a gate run's exit files once its outcome is read: nothing keeps them, each run has its own. Its log stays: the ledger
 *  names it (gate-log.ts), and the newest ones of each space are what is kept */
function forgetGate(run: GateRun) {
  for (const f of [run.exit, `${run.exit}.tmp`]) fs.rmSync(f, { force: true })
}

/** a gate run thrown away (a newer one replaces it, a restart left it dead, or its task is gone): its whole process
 *  group is killed, as at its limit, and its exit files go now and once more after a moment for an exit code written as the
 *  kill landed. A stale run of the same task is by definition unwanted: it must never go on forking sleep. */
function dropGate(run: GateRun) {
  killGroup(run.pid)
  forgetGate(run)
  setTimeout(() => forgetGate(run), 1000).unref()
}

/** a gate's end: its exit code and words; past timeoutMs from its start, its process group is killed (124); gone with no
 *  code, GATE_GONE: and then how its shell ended is said in the server's log and as the last line of its words (the
 *  ledger keeps that line), since a shell that dies leaves nothing else to tell a kill from a failure */
export async function waitGate(run: GateRun, timeoutMs: number, every = 250): Promise<{ code: number; out: string }> {
  const read = () => (fs.existsSync(run.log) ? fs.readFileSync(run.log, 'utf8') : '')
  for (;;) {
    if (fs.existsSync(run.exit)) return { code: Number(fs.readFileSync(run.exit, 'utf8').trim()), out: read().trimEnd() }
    if (!alive(run.pid)) {
      // it may have written its code just as it ended
      await Bun.sleep(50)
      if (fs.existsSync(run.exit)) return { code: Number(fs.readFileSync(run.exit, 'utf8').trim()), out: read().trimEnd() }
      // its shell is gone, so its `exit` event is on its way: the run's own label is waited for (a moment), not its fate
      for (let i = 0; i < 10 && shellEnd.get(run) === ''; i++) await Bun.sleep(50)
      const words = read().trimEnd()
      const how = `its shell ${shellEnd.get(run) || 'is gone'} with no exit code, ${Date.now() - run.at} ms after it started`
      trainLog(`gate run ${basename(run.log)} (${run.task ?? 'no task'}): ${how}${words ? `; its words end: ${words.slice(-300)}` : ''}`)
      return { code: GATE_GONE, out: [words, how].filter(Boolean).join('\n') }
    }
    if (Date.now() - run.at > timeoutMs) {
      killGroup(run.pid)
      return { code: 124, out: read().trimEnd() }
    }
    await Bun.sleep(every)
  }
}

/** how many times main may move while a merge gate runs before the merge gives up for now */
const GATE_ROUNDS = 3
/** the most merges one train takes (merge.train) */
const TRAIN_MAX = 8
/** up to three paths, then how many more: `a.md, b.md, c.md and 2 more` */
const pathList = (files: string[]) => (files.length > 3 ? `${files.slice(0, 3).join(', ')} and ${files.length - 3} more` : files.join(', '))

/** why a task waits to start: its slots are taken, the machine is busy, every model of its space ran out (a start
 *  would only be cut off as well), its tasks that were cut off go back to work first (source.ts, return.ts), its
 *  space's own cap (space.maxTasks, inside the machine's) is full (another space's task may still start), or its turn in
 *  the line has not come (tasks ahead of it start first, one every machine.startEvery) */
export type HeldWhy = 'slots' | 'machine' | 'models' | 'resume' | 'space' | 'model' | 'blocked' | 'zero' | 'spaceZero' | 'turn'

/** the held reasons the machine gives every task alike: while one holds, nothing on it starts, so no task is stepped over */
const MACHINE_WIDE = new Set<HeldWhy>(['slots', 'machine', 'zero'])
/** a reviewer of a task's chain: its step (0: its own reviewer, n: its backup n) and its harness */
export interface ReviewStep {
  n: number
  h: Harness
  /** the human chose this reviewer for the task (keptOk): models.minPriority does not stop it */
  allow?: true
}

/** a round the agent counted, and the reviewer it runs with (leased until --done): `why` is the primary's block, when the
 *  round runs on a backup */
export interface Round {
  round: number
  rounds: number
  reviewer: Harness
  n: number
  key: string
  why?: Blocked<ReviewStep>
  /** a short review of only what a rebase or merge of the base changed, outside the brief's rounds */
  rebase?: true
}

/** most rounds of one task a reviewer that reviewed nothing gives back (reviewFailed): past it such a round counts */
export const LOST_ROUNDS_MAX = 2

/** what became of a round whose reviewer reviewed nothing: given back, or why not (it counts, it never counted, it was
 *  recorded after all, it was given back already, or there is no round) */
export interface Lost {
  why: 'given' | 'bound' | 'rebase' | 'recorded' | 'again' | 'none'
  round?: number
  /** rounds of this task given back so far, this one included when it was */
  lost: number
  /** a lease was held and is released */
  freed?: true
}

/** a round finished and recorded on the commit it reviewed, so what merges was seen by fresh eyes */
export interface Reviewed {
  round: number
  commit: string
  reviewer: Harness
  at: number
  /** a short review of only what a rebase or merge of the base changed in the own diff, outside the brief's rounds */
  rebase?: true
}

/** a final commit taken unreviewed because every review round was used: the commit, where the last reviewed one was, and
 *  the line Shepherdr adds to the task's Facts (never the agent's own words: it is said even when the agent says nothing) */
export interface Unreviewed {
  head: string
  /** the last reviewed commit still on the branch, when there is one: the fix is what came after it */
  since?: string
  text: string
}

/** a task's Facts as people and the merge read them: what its agent wrote, with Shepherdr's own line first when its final
 *  commit was taken unreviewed (a warning goes to the front of the facts, as the agent skill says of a failure) */
export const factsOf = (t: Pick<TaskRec, 'facts' | 'unreviewed'>) => [t.unreviewed?.text, t.facts].filter(Boolean).join(' · ') || undefined

export const HELD = {
  slots: 'Waiting for a free slot',
  turn: 'Waiting for its turn',
  machine: 'Waiting for the machine',
  models: 'Waiting: every model ran out',
  resume: 'Waiting: cut-off tasks go back to work first',
  space: 'Waiting for a free slot of its space',
  model: 'Waiting for a free slot of its model',
  blocked: 'Blocked: every model it may use is 0 allowed',
  zero: 'This machine is set to 0 tasks',
  spaceZero: 'Its space is set to 0 tasks',
} as const

/** a task held only by the spacing between starts (machine.startEvery), with nothing ahead of it: its line says so */
export const TURN_GAP = 'Waiting for the gap between starts'

/** a word, a number or one symbol of a line's text (Engine.words) */
const TOKEN = /\p{L}[\p{L}\p{N}_'-]*|\p{N}+|[^\s\p{L}\p{N}]/gu
/** the numbers a text spells out: a count a conflict resolution recomputes is not a word of the task's own */
const NUMBER_WORDS = new Set(
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand'.split(
    ' ',
  ),
)

/** queued tasks are first looked at once herdr has told which agents are alive: a go sent before would start a second */
const RECHECK_FIRST = 15_000

/** a scheduled task whose time passed by more than this was missed: Shepherdr was off, or the machine asleep, and its
 *  chat says so when it starts */
const MISSED_BY = 60_000

/** the branch every task's worktree gets */
const branchFor = (t: TaskRec) => `work/${t.n}-${G.slug(t.title)}`

/** one backup of a role's chain, in turn (n: its place, 1 for Backup 1): the harness it goes in on, or why it can't */
export type BackupPlan = { n: number; to?: { kind: string; model?: string; effort?: string }; why?: string }

/** its herdr space's name */
const labelOf = (t: TaskRec) => `${t.id} ${t.title}`

/** "7 days", "1 day", "off": how long a Done task stays before it archives itself (tasks.archiveAfter); null: never */
export function archiveAfterMs(v: string) {
  const m = v.trim().match(/^(\d+)(\s*days?)?$/i)
  return m && Number(m[1]) > 0 ? Number(m[1]) * 86_400_000 : null
}

/** "7 days", "off": the same span as tasks.archiveAfter, for how long kept work may stay (tasks.keptExpiry) */
function keptExpiryMs(v: string) {
  return archiveAfterMs(v)
}

/** "30 days", "off": the same span, for how long a chat's attachments may stay after a task archives (tasks.inboxKeep) */
function inboxKeepMs(v: string) {
  return archiveAfterMs(v)
}

/** a Done task's kept work is named in news this often, one line per space (cleanup's one-time news is only the first) */
const KEPT_REMIND_MS = 7 * 86_400_000

/** leftovers of finished tasks are swept up this long after starting, and then every hour */
const SWEEP_FIRST = 20_000
const SWEEP_EVERY = 3_600_000
/** an ended task's agent still 'working' this long after it finished never settles on its own: interrupt and end it
 *  (upstream herdr-task's DONE_WORKING_MS) */
const DONE_WORKING_MS = 15 * 60_000

/** shepherdr merge answers within this long: under the two minutes after which an agent's shell (Claude Code's)
 *  moves a command to the background. The shepherdr command itself gives up a little later (server/cli.ts, the
 *  helper's shepherdr) */
export const MERGE_DEADLINE = 90_000
/** how long `shepherdr review` waits for a free reviewer before it asks its agent to end its turn (as the merge waits) */
export const REVIEW_DEADLINE = 90_000
/** how often that wait looks for a free reviewer */
const REVIEW_POLL = 2_000
/** how long a round's reviewer may hold its slot: 45 minutes from the round's count (the headless reviews the brief allows
 *  run minutes: the skill's timeout is 15, 900 s — still shorter than this hold), and as long after its agent's turn ended
 *  without `shepherdr review --done` */
export const REVIEW_TIMEOUT = 45 * 60_000

/** done tasks' pull requests are looked at for news (failed checks, comments) this long after starting, then this often */
const WATCH_FIRST = 30_000
const WATCH_EVERY = 120_000
/** a working task with no sign of life this long (no output, status report or commit) has stalled; looked at this often */
export const STALL_QUIET = 20 * 60_000
const STALL_EVERY = 60_000
const troubleOf = (e: unknown) => ((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 90)

/** a title fits one row: one too long (from an automation saved before the limit) is cut at a word */
const short = (title: string) =>
  title.length > TITLE_MAX
    ? `${title
        .slice(0, TITLE_MAX)
        .replace(/\s+\S*$/, '')
        .slice(0, TITLE_MAX - 1)}…`
    : title

/** the longest reason a change of priority keeps (its log, and the line of its task's brief) */
const PRIORITY_WHY_MAX = 300

/** a reason as one line of words: its blanks collapsed, cut at PRIORITY_WHY_MAX at a word; none when it says nothing */
function oneLine(text?: string): string | undefined {
  const t = (text ?? '').replace(/\s+/g, ' ').trim()
  if (t.length <= PRIORITY_WHY_MAX) return t || undefined
  return `${t
    .slice(0, PRIORITY_WHY_MAX)
    .replace(/\s+\S*$/, '')
    .slice(0, PRIORITY_WHY_MAX - 1)}…`
}

/** the keys of a task added at a level that is not normal: the level, and a log of one entry saying who set it and why */
function priorityFields(o: { level: RaisedLevel; by: string; why?: string }): Pick<TaskRec, 'priorityLevel' | 'priorityLog'> {
  return { priorityLevel: o.level, priorityLog: [{ at: Date.now(), by: o.by, from: 'normal', to: o.level, ...(o.why ? { why: o.why } : {}) }] }
}

/**
 * A stored record's level and log made whole, once, as it is read: a level that is not high or critical (a newer
 * release's, a hand-edited one, a `normal`, which is never written) goes, as does a log that is not a list, an entry
 * with a part missing or of the wrong type, and entries past the log's cap. Whether anything changed.
 */
function tidyPriority(t: Pick<TaskRec, 'priorityLevel' | 'priorityLog' | 'scheduled'>): boolean {
  let changed = false
  const own = t as { priorityLevel?: unknown; priorityLog?: unknown }
  if (own.priorityLevel !== undefined && !raisedLevelOf(own.priorityLevel)) {
    delete own.priorityLevel
    changed = true
  }
  if (t.scheduled?.priorityLevel !== undefined && !raisedLevelOf(t.scheduled.priorityLevel)) {
    delete t.scheduled.priorityLevel
    changed = true
  }
  if (own.priorityLog !== undefined) {
    const list = Array.isArray(own.priorityLog) ? (own.priorityLog as Partial<PriorityChange>[]) : []
    const whole = list.filter((c) => !!c && typeof c.at === 'number' && typeof c.by === 'string' && priorityLevelOf(c.from) === c.from && priorityLevelOf(c.to) === c.to).slice(-PRIORITY_LOG_MAX)
    if (!Array.isArray(own.priorityLog) || whole.length !== list.length) {
      if (whole.length) own.priorityLog = whole
      else delete own.priorityLog
      changed = true
    }
  }
  return changed
}

/** A title someone writes is refused when it would not fit one line of the tasks list on a phone. */
export function checkTitle(title: string) {
  const t = title.trim()
  if (t.length > TITLE_MAX) throw new Error(`That title is ${t.length} characters: at most ${TITLE_MAX} are accepted, and ${ROW_MAX} or fewer fit a phone's task row (the rest goes in the brief)`)
  return t
}

export function age(t: number) {
  const s = Math.max(0, (Date.now() - t) / 1000)
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

const ago = (t: number) => (age(t) === 'now' ? 'just now' : `${age(t)} ago`)

// made once: toLocaleTimeString(…, options) builds a new formatter on every call, and a snapshot says the time hundreds of times
const HM = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

function clock(t: number) {
  const d = new Date(t)
  const today = new Date().toDateString() === d.toDateString()
  const hm = HM.format(d)
  return today ? `today ${hm}` : `${DAY.format(d)} ${hm}`
}

type Events = {
  changed: []
  /** news for coordinators: a task was added, waits on you, is ready, merged or closed; main went red on GitHub */
  /** card: one for the project's chat that no task's status posts (main went red) */
  news: [
    project: string,
    text: string,
    kind: 'added' | 'ready' | 'need' | 'done' | 'red' | 'stalled',
    about: { task: string; event: 'added' | 'ready' | 'needs-you' | 'merged' | 'closed' | 'main-red' | 'stalled' },
    card?: Omit<UpdateCard, 'id'>,
  ]
  /** a card for its project's chat: the task now waits on you (needs you, or ready), or it is done */
  card: [task: TaskRec, status: TaskStatus, sub: string]
  /** a task was stopped, merged, closed or deleted: what it had running beside its agent (its shared browser) goes;
   *  for good (forget) unless it was only stopped */
  gone: [task: TaskRec, forget: boolean]
}

/** a message you wrote makes the agent busy a moment later: until then it counts as working */
const ANSWER_GRACE = 6000

/** an agent that never gets to work on its brief leaves To do after this long anyway (and then waits on you) */
const BRIEF_WAIT = 120_000

/** what a task for later (task add --later) is told: its agent reads the brief and waits for a go */
const LATER = "Don't start yet: wait for a go."

/** who a `task tell` comes from, when an agent's own shell runs it: what it says about itself (chatlines.FromAgent) */
export type TellFrom = { name: string; pane?: string; space?: string; task?: string }

/**
 * What one computation of the machine's line reads once for every task in it, instead of once per task: how many tasks
 * work in each space, and the runs that hold the models' caps. A line of 200 held tasks on a machine of 1,500 asks each
 * of those 200 times otherwise, on every snapshot.
 */
export interface Pass {
  inSpace: Map<string, number>
  runs?: Map<string, Run>
}

/**
 * The line tasks wait in to start on this machine, computed once for every row, table and pass that reads it: the tasks
 * holding now in the order release() starts them (first in line, then each space's place in the queue — space.priority —
 * then how long they waited), the wait each one has of its own (its space's cap, its own model, its space's models, which
 * the ones behind it are stepped over for), and what is truly ahead of each: how many tasks that could start, and the
 * spaces they are in, in the line's order.
 */
export interface StartLine {
  order: TaskRec[]
  own: Map<string, HeldWhy | undefined>
  ahead: Map<string, { count: number; spaces: string[] }>
}

export class Engine extends Emitter<Events> {
  /** how often the advisor was asked about a chat's questions (Settings → Agents → Advisor): the eval record keeps it */
  adviceCount?: (chat: string) => number
  /** the folder its files are in, taken when it is made: a test's world keeps its own, whatever comes after it */
  private dir = home()
  /** every gate run's log is kept, and its line is written to the ledger beside them (gate-log.ts); `keep` and `max` are
   *  how many logs a space keeps and the size the ledger is rotated at (a test makes them small) */
  readonly gateLedger = new GateLedger(join(this.dir, 'gates'))
  /** main: by project path, the failing commit on GitHub's main its coordinator was told of, until main is green */
  private data = readJson<{ next: Record<string, number>; tasks: TaskRec[]; red?: Record<string, string>; holds?: Record<string, Hold> }>('tasks.json', { next: {}, tasks: [] }, this.dir)
  readonly taskIds: TaskIds
  private starting = new Set<string>()
  /** started, its brief not yet taken up: To do until its agent works on it */
  private briefing = new Set<string>()
  private wrote = new Map<string, number>()
  /** when its agent last reported its progress (shepherdr status) */
  private heard = new Map<string, number>()
  private later = new Map<string, ReturnType<typeof setTimeout>>()
  /**
   * Merges a restart of Shepherdr cut short: a gate that went on by itself (startGate) is found again, and its merge goes
   * on from it, its agent told how it went; a merge that only waited in line takes its place in line again, in the
   * order it had, and its agent hears how it went as well; any other merge in flight went with the server that ran it,
   * so the task is back at its turn, its row and its agent saying to merge again.
   */
  resumeMerges() {
    // a hold on a line that a restart found past its time ends now, with its line in the log
    this.runner.holds.start()
    this.sweepGates()
    const cut = this.tasks.filter((x) => !ended(x) && !this.runner.landings.has(x.id) && x.landing && ['gate', 'merge', 'queue'].includes(x.landing.step))
    // the gate that goes on is first in its repo's line, then those that waited, as they stood
    const rank = (x: TaskRec) => (x.landing!.step === 'gate' ? 0 : x.landing!.step === 'queue' ? 1 : 2)
    for (const t of cut.sort((a, b) => rank(a) - rank(b) || a.landing!.at - b.landing!.at)) {
      const g = t.gateRun
      if ((t.landing!.step === 'gate' && g && (fs.existsSync(g.exit) || alive(g.pid))) || t.landing!.step === 'queue') {
        this.runner.lateFor.add(t.id)
        // it took its place in line (or its gate) only after its pre-flight passed: it goes on, not through the door again
        void this.merge(t.id, { self: true, resumed: true }).catch(() => undefined)
        continue
      }
      const gate = t.landing!.step === 'gate'
      t.landing = undefined
      if (g) this.dropRun(g)
      t.gateRun = undefined
      t.mergeStop = `Merge${gate ? ' gate' : ''} interrupted by a restart: run shepherdr merge again`
      this.saveNow()
      this.settle(t)
      // a train's pre-flight or gate the restart cut short left its head's worktree detached at a stack: back on its branch
      void this.reattach(t)
      void this.agents
        .send(this.key(t), hidden(`Shepherdr restarted while your merge ran${gate ? ' (its gate was stopped)' : ''}: nothing was merged. Run shepherdr merge ${t.id} again.`, 'merge'))
        .catch(() => undefined)
    }
  }

  /**
   * Gates a restart found that nothing waits for: a run past its limit, one whose task is gone or no longer merging, or
   * one left by a run that never came back. Their process groups are killed. A gate younger than its limit, of a task
   * that still wants it, is left alone: resumeMerges finds it again and the merge goes on from it.
   */
  sweepGates() {
    const dir = join(this.dir, 'gates')
    const live = new Set([
      ...this.tasks.filter((t) => t.gateRun && !ended(t) && !t.stopped && !t.archived && t.landing?.step === 'gate' && Date.now() - t.gateRun.at <= GATE_TIMEOUT).map((t) => t.gateRun!.exit),
      // a pre-flight this Shepherdr started is its own to wait for; only one a restart left behind is an orphan
      ...[...this.preRuns.values()].flatMap((rs) => [...rs].map((r) => r.exit)),
    ])
    // the command's exit-file path names the run, even when no task record for it is left: '<dir>/<name>.exit'.
    // No gate files: no process of this home's can be a gate, so do not walk /proc at all (finished runs keep their
    // logs, so once a gate has run here this is one walk a start).
    let files: string[] = []
    try {
      files = fs.readdirSync(dir)
    } catch {
      /* no gate has run here yet */
    }
    if (files.length) {
      const here = dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      for (const p of processes()) {
        const name = p.cmd.match(new RegExp(`${here}/([^\\s']+?)\\.exit`))?.[1]
        if (name && !live.has(join(dir, `${name}.exit`))) killGroup(p.pid)
      }
    }
    let changed = false
    for (const t of this.tasks) {
      const g = t.gateRun
      if (g && (ended(t) || t.stopped || t.archived || Date.now() - g.at > GATE_TIMEOUT || t.landing?.step !== 'gate')) {
        this.dropRun(g)
        t.gateRun = undefined
        changed = true
      }
    }
    if (changed) this.save()
  }

  /** a gate run thrown away: killed with its exit files (dropGate), and its line in the ledger as one stopped */
  private dropRun(run: GateRun) {
    dropGate(run)
    this.gateLedger.record(run, 'stopped')
  }

  /** a task going away (closed, stopped, archived or deleted) must not leave its gate running in its worktree */
  private dropTaskGate(t: TaskRec) {
    // its pre-flight, still running in its worktree, goes too: its merge is told it was stopped
    for (const r of this.preRuns.get(t.id) ?? []) dropGate(r)
    const g = t.gateRun
    if (!g) return
    this.dropRun(g)
    t.gateRun = undefined
    this.save()
  }

  /** a landing task's line: the landing's own words, and for a merge waiting in a held line, the hold's: by whom, until when, why */
  private landingWords(t: TaskRec, now = Date.now()) {
    const held = t.landing?.step === 'queue' ? this.runner.heldBy(this.places.space(t.project)?.path ?? '') : undefined
    return held ? `Merge line ${held}` : landingLine(t.landing!, t.base, now)
  }

  /**
   * The log of the run going on for a task's merge (the gate, or the pre-flight before it), or undefined: the one the
   * web app streams live. A rider of a train rides the head's run — the same log — so it looks at the head's run; a
   * pre-flight's run is keyed by the task that asked for it, and a train's probes all ask from its head. Only the run
   * going is here: a finished run's log is on disk, and the caller falls back to it.
   */
  liveGate(t: TaskRec): { kind: 'gate' | 'preflight'; log: string; at: number } | undefined {
    const train = t.landing?.train
    const head = train ? (this.tasks.find((x) => x.id === train) ?? t) : t
    const g = head.gateRun
    if (g && !fs.existsSync(g.exit) && alive(g.pid)) return { kind: 'gate', log: g.log, at: g.at }
    const pre = this.preRuns.get(head.id)
    if (pre?.size) {
      const newest = [...pre].sort((a, b) => b.at - a.at)[0]
      return newest ? { kind: 'preflight', log: newest.log, at: newest.at } : undefined
    }
    return undefined
  }

  /** a worktree a run cut short by a restart left detached (a train's stack checked out for its pre-flight or gate): back on its branch */
  private async reattach(t: TaskRec) {
    if (!t.worktree || !t.branch) return
    try {
      if (!(await G.git(t.worktree, 'branch', '--show-current')).out) await G.git(t.worktree, 'checkout', '--quiet', t.branch)
    } catch {
      // the folder is gone (the task was put away meanwhile): nothing is left to put back
    }
  }

  /** how long shepherdr merge may take before it answers that it isn't through yet (tests shorten it) */
  mergeDeadline = MERGE_DEADLINE
  /** the merge's catch-up fetch, shorter than the caller's deadline so a remote that does not answer frees the queue
   *  with words about it, rather than holding the repo until sh()'s default git bound (tests shorten it) */
  mergeFetchMs = 20_000
  /** the merges, their pull requests and GitHub's checks, and the line each repo's merges take (merge.ts) */
  private runner: MergeRunner
  /** tasks whose place is being put away */
  private cleaning = new Set<string>()
  /** ended tasks whose stuck agent is being ended, so the sweep and a status event cannot both force-close it */
  private endingDone = new Set<string>()
  private sweeps: ReturnType<typeof setTimeout>[] = []
  /** the timer that starts the next scheduled task at its time */
  private dueTimer?: ReturnType<typeof setTimeout>
  private wt: Worktrees
  /** other machines' tasks, for a task queued after one (the main copy only: it is the one that sees them) */
  peerTask?: PeerTask
  /** its agent's turn the provider cut off (retry.ts): waited out, or given up */
  retry?: (key: string) => Retry | undefined
  /** its backup took over for a reason waiting can't fix: the primary Settings name is what the human may want back
   *  (source.ts keeps it, and asks it later whether it answers again) */
  noteTookOver?: (t: TaskRec, ran: Harness, to: Harness, why: string) => void
  /** its agent was cut off for good and waits for the human (no backup, one that couldn't start, or the backup cut off
   *  too): what started again once its provider answers (source.ts, return.ts) */
  noteStuck?: (t: TaskRec, ran: Harness, why: string) => void
  /** its backup took over for an error that passes by itself: the model it left is held out until then, for every new start
   *  and every way back on this machine (source.ts, return.ts Returns.hold) */
  holdModel?: (ran: Harness, until: number) => void
  /** its space waits before a task starts: every model ran out, or its cut-off tasks go back to work first */
  startsWait?: (t: TaskRec) => 'models' | 'resume' | undefined
  /** it was cut off and the way back takes it again (source.ts goingBack): once a slot is free, or once its model answers */
  goesBack?: (t: TaskRec) => 'slot' | 'model' | undefined
  /** its agent waits to move onto its priority's models (levelMove): where, and until when, in words (source.ts levelMoveWords) */
  levelMoveWords?: (t: TaskRec) => string | undefined
  /** its backup agent is taking over */
  private handing = new Set<string>()
  /** chats whose last start never became a turn (start.ts): when it failed and the words it shows, so a relaunch loop
   *  leaves it to the human until someone writes */
  private failedStarts = new Map<string, { at: number; why: string }>()
  /** tasks waiting to start again (waitsToWake) that were refused for a cap that is full: since when, and what holds
   *  them (their row says it, and the one that waited longest starts first). Kept in memory: the words themselves are in
   *  the outbox, and the pass finds the rest again after a restart */
  private roomWaits = new Map<string, { since: number; hold: Blocked<null>[] }>()
  /** the agents being started again for what waits for them (resume): one start per task, so a message that comes while
   *  it starts joins it instead of making a second one */
  private waking = new Map<string, { fresh: boolean; p: Promise<unknown> }>()
  /** a CLI is installed here (a test says) */
  installed = (kind: string) => !!Bun.which(baseKind(kind))
  /** the provider of a model key is out now (its run-outs, or the return watch's outage: source.ts): a harness out is not
   *  chosen, the next of its chain is (choose.ts). Unset: nothing is out */
  outNow?: (key: string) => { until?: string; model?: true } | undefined
  /** the usage of the provider of a model key is at or past the quota switch of a space now (quota-switch.ts; source.ts): a
   *  new start skips that entry of its chain. Unset, or off at that space: nothing is held by it */
  quotaNow?: (key: string, space: string) => QuotaHold | undefined
  /** what a chain does at a space when the quota switch alone holds every entry that could start (quota.switchLast) */
  quotaLast?: (space: string) => SwitchLast
  /** the headless runs (the advisor's, the reviewer's) that hold a slot while they run: lease, unlease */
  private leased = new Map<string, Run>()
  /** the starts and switches on their way (a chat's key → the run it goes to): counted on the model they go to from the
   *  moment it is chosen, before its agent shows it, so two starts in a row never both take the last slot (claim) */
  private claims = new Map<string, Run>()
  /** the rounds running now: when each was counted, since when its agent's turn has not been working, and the commit
   *  its reviewer was sent to read */
  private reviewing = new Map<string, { since: number; idle?: number; round?: Round; commit?: string }>()
  /** tasks whose `shepherdr review` is waiting for a reviewer now (retryReviews leaves them to it) */
  private reviewLive = new Set<string>()
  /** how long `shepherdr review` waits for a free reviewer (tests shorten it), how often it looks, and how long a round
   *  holds its reviewer (REVIEW_TIMEOUT) */
  reviewDeadline = REVIEW_DEADLINE
  reviewPoll = REVIEW_POLL
  reviewTimeout = REVIEW_TIMEOUT
  /** how loaded this machine is now: over a start limit (health.ts busy), and whether herdr answers; none until first
   *  measured, which holds nothing by load */
  machine?: () => { busy?: 'cpu' | 'memory' | 'io'; herdr: boolean } | undefined
  /** when a held task last started while load decided */
  private lastStart = 0
  /** how many times this machine's line was computed: one per snapshot, however many held rows it builds (a test counts
   *  it, see startLine) */
  lineComputations = 0
  private releasing = false
  private checking = false

  constructor(
    private agents: Agents,
    private chats: Chats,
    private places: Places,
    private settings: Settings,
    h?: HerdrSpaces,
    /** the usage ledger: a task's row joins its agent chat's rolling totals here (none in a test without one) */
    private usage?: UsageLedger,
    /** the evaluation ledger: a finished task's numbers, and the human's rating of it (none in a test without one) */
    private evals?: EvalLedger,
  ) {
    super()
    // the logs of the runs going on are never pruned
    this.gateLedger.live = () => [...this.tasks.flatMap((t) => (t.gateRun ? [t.gateRun.log] : [])), ...[...this.preRuns.values()].flatMap((rs) => [...rs].map((r) => r.log))]
    // the merges, their pull requests and GitHub's checks (merge.ts): what they read of the engine is handed over here,
    // once; the two deadlines as getters, so a test that shortens one after the engine is made is read as it stands
    const engine = this
    this.runner = new MergeRunner({
      tasks: () => engine.tasks,
      agents: this.agents,
      chats: this.chats,
      places: this.places,
      settings: this.settings,
      get mergeDeadline() {
        return engine.mergeDeadline
      },
      get mergeFetchMs() {
        return engine.mergeFetchMs
      },
      emit: (ev, ...a) => engine.emit(ev, ...a),
      saveNow: () => engine.saveNow(),
      flush: () => engine.flush(),
      writeFailed: (e) => engine.writeFailed(e),
      settle: (t) => engine.settle(t),
      proj: (t) => engine.proj(t),
      nameOf: (t) => engine.nameOf(t),
      key: (t) => engine.key(t),
      req: (id) => engine.req(id),
      red: (path) => engine.data.red?.[path],
      setRed: (path, sha) => {
        engine.data.red ??= {}
        engine.data.red[path] = sha
      },
      clearRed: (path) => {
        if (engine.data.red) delete engine.data.red[path]
      },
      starter: (t) => engine.starter(t),
      sendBack: (t, text) => engine.sendBack(t, text),
      cleanup: (t) => engine.cleanup(t),
      mergedAlready: (t) => engine.mergedAlready(t),
      reviewGate: (t) => engine.reviewGate(t),
      gate: (t, repo, space, wt, on, refresh) => engine.gate(t, repo, space, wt, on, refresh),
      preflight: (t, repo, space, wt) => engine.preflight(t, repo, space, wt),
      train: (t, p, wt) => engine.train(t, p, wt),
      settleFound: (t, p, wt) => engine.settleFound(t, p, wt),
      trainSize: (space) => engine.trainSize(space),
      holds: () => (engine.data.holds ??= {}),
    } satisfies MergeHost)
    this.taskIds = new TaskIds(this.places.spaces, this.data, (name) => placeId.space(name), this.dir)
    this.places.takenTaskKeys = () => this.taskIds.keys()
    this.wt = new Worktrees(h, this.dir)
    let snapped = false
    // tasks from before statuses came from the agent: a finished one is merged, and was cleaned up then
    for (const t of this.data.tasks as (Omit<TaskRec, 'after'> & { stage?: string; after?: string | string[] })[]) {
      if (t.stage === 'done') Object.assign(t, { merged: true, cleaned: true })
      delete t.stage
      // Freeze older queued records before any space setting can change.
      if (!t.base) {
        t.base = this.places.space(t.project)?.base
        snapped ||= !!t.base
      }
      // from an older way a task waited on another one's merge
      if (typeof t.after === 'string') delete t.after
      // a priority level this release does not know (a newer release's, or a hand-edited file) reads as normal, and so
      // does a stored `normal`, which is never written; its log is kept only as far as it is whole
      snapped = tidyPriority(t) || snapped
      // from when the Watcher put what a task asks in a few words
      delete (t as { gist?: unknown }).gist
      // a hold older than the agent's latest launch (or on a task that already reported ready) is stale from before restart cleared held
      if (t.held && !ended(t as TaskRec) && (t.reported || (this.agents.record(this.key(t as TaskRec))?.started ?? 0) > t.held.since)) {
        t.held = undefined
        snapped = true
      }
    }
    if (snapped) this.save()
    queueMicrotask(() => {
      // saved for later with no agent, before every task got one at once: its agent starts now and waits for a go
      let chain = Promise.resolve()
      for (const t of this.tasks.filter((t) => t.told === 'todo' && !t.worktree && !ended(t) && !t.stopped && !t.trouble)) {
        if (!t.desc.includes(LATER)) t.desc = `${t.desc || t.title}\n\n${LATER}`
        chain = chain.then(() => this.startTask(t)).catch((e) => this.troubled(t, e))
      }
    })
    // herdr has told which agents are alive: what waits for other tasks may go, and a task whose time passed while
    // Shepherdr was off starts now — the machine's room can be seen, so it waits for a slot like any other
    const recheck = setTimeout(() => {
      this.duePass()
      this.armDue()
      this.resumeQueue()
      this.resumeMerges()
      this.resumeTakeovers()
      this.wakeWaiting()
    }, RECHECK_FIRST)
    recheck.unref?.()
    this.sweeps.push(recheck)
    // a repo that gained its GitHub remote after it was added shows it from the start
    queueMicrotask(() =>
      Promise.all(this.places.spaces.map((p) => this.places.recheckGithub(p))).then(
        () => this.emit('changed'),
        () => undefined,
      ),
    )
    // once herdr has told which agents are at work: a restart (main updated by a merge) cuts a clean-up short
    const first = setTimeout(() => {
      this.autoArchive()
      this.sweep().catch(() => undefined)
    }, SWEEP_FIRST)
    const every = setInterval(() => {
      this.autoArchive()
      this.sweep().catch(() => undefined)
    }, SWEEP_EVERY)
    first.unref?.()
    every.unref?.()
    this.sweeps.push(first, every)
    const watch = () =>
      this.watchPrs()
        .then(() => this.watchMains())
        .catch(() => undefined)
    const watchFirst = setTimeout(watch, WATCH_FIRST)
    const watchEvery = setInterval(watch, WATCH_EVERY)
    watchFirst.unref?.()
    watchEvery.unref?.()
    this.sweeps.push(watchFirst, watchEvery)
    const stalls = setInterval(() => this.checkStalls(), STALL_EVERY)
    stalls.unref?.()
    this.sweeps.push(stalls)
    // a restart is where a cleanup that never finished leaves its mark: drop records no screen can reach (PERFS-12)
    this.pruneAgentRecords()
    // and sweep the task temp folders of tasks that are gone or archived, without touching anything outside the root.
    // Only the server that owns these tasks may sweep the shared root: a proof server (or another worktree's dev server)
    // has no tasks of its own here and must not remove the folders of tasks running under another Shepherdr home.
    if (launchesAgents()) this.sweepTaskTmp()
  }

  /** at start: the temp folders of tasks that no longer exist or were archived have no owner, so they go. A task that
   *  is merely Done keeps its folder until cleanup (or keeps it with its kept work), and a live one always keeps it.
   *  An unreadable, missing or empty tasks.json is not an empty task list: leave every folder alone until one can be read. */
  private sweepTaskTmp() {
    const file = join(this.dir, 'tasks.json')
    if (readOnly(file) || !existsSync(file) || statSync(file).size === 0) return
    sweepTaskTmp(new Set(this.tasks.filter((t) => !t.archived).map((t) => t.id)))
  }

  /** put-away's last step: stop what still runs from a task's temp folder, then remove it. A task that kept work keeps
   *  its folder, shown in shepherdr status beside the kept worktree, until that work is finally removed. */
  private async clearTmp(t: TaskRec) {
    try {
      await clearTaskTmp(t.id)
      // coverage-exempt: a folder that cannot be removed here (permissions, a child still writing in it) cannot be forced in a test
    } catch {
      /* a folder that will not go must not stand in the way of the put-away the rest of which already succeeded */
    }
  }

  /** drop records whose task is gone from the engine: their chat is gone with the task, so nothing reads their CLI
   *  logs. Every other record stays. A task still held keeps both chat roles, archived ones included — their chats
   *  still read their logs. A coordinator's chat is kept even when its space is gone: removing a space keeps its chat
   *  and brings it back if the space is added again (source.ts removeSpace), so it can still be opened. */
  private pruneAgentRecords() {
    // a tasks.json that could not be read is frozen (store.ts), and a missing or empty one is a store never written or
    // torn off whole: in each case this.data holds an empty fallback, not the truth. Pruning against it would drop every
    // task's chat records. Leave them until the file is really there.
    const file = join(this.dir, 'tasks.json')
    if (readOnly(file) || !existsSync(file) || statSync(file).size === 0) return
    const tasks = new Set(this.tasks.map((t) => t.id))
    this.agents.prune((key) => !key.includes('/') || tasks.has(key.split('/')[0]))
    // and what still waits for the agent of a task that ended, was archived or is gone: dropped (a coordinator's, and a live
    // task's, stay), so it never goes in to an agent started again later
    this.agents.dropWaiting((key) => {
      if (!key.includes('/')) return false
      const t = this.task(key.split('/')[0])
      return !t || ended(t) || !!t.archived
    })
  }

  get tasks() {
    return this.data.tasks
  }

  task(id: string) {
    const list = this.data.tasks
    const key = id.toUpperCase()
    // by an index of ids: a task is looked up hundreds of times a snapshot (each queue, each dependency), and a scan of
    // every id was most of a cold start. A hit is checked where it stands, so a list changed since never answers with
    // the wrong task; anything else is the scan it always was, and makes the index again when it finds the task
    const i = this.byId?.list === list ? this.byId.at.get(key) : undefined
    const hit = i === undefined ? undefined : list[i]
    if (hit && hit.id.toUpperCase() === key) return hit
    const found = list.find((t) => t.id.toUpperCase() === key)
    if (found) this.byId = { list, at: new Map(list.map((t, j) => [t.id.toUpperCase(), j])) }
    return found
  }

  /** where each task is in the list, by its id in capitals (task) */
  private byId?: { list: TaskRec[]; at: Map<string, number> }

  /** tasks.json is a whole 6.7 MB store rewritten on the event loop. A change is coalesced to one compact write at the
   *  end of its turn (dirty flag + one queued microtask); the bursty, harmless ones wait a short unref'd timer; a
   *  transition whose loss after a crash would repeat a side effect is written before the engine goes on. stop() and
   *  drain() flush what is still held, as UsageLedger and agents.ts do for their big stores. */
  saveAfter = 1000
  private saveDirty = false
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private saveFlushQueued = false

  /**
   * The call sites, by group (this change's line numbers):
   *  - now (durable, saveNow): a task added and its id reserved (add ×2), an agent launched (go, release ×2,
   *    beginScheduled, startTask ×2, launch, startNow, restart, resumeTakeovers, cantGoOn ×3, park), a merge recorded
   *    (resumeMerges, retuneReviewers, done, prOf, runGate ×2, train ×2, push, openPrNow, land, watchPr, nudgeToMerge,
   *    watchMain ×2, toldFailed, merge ×2, inLineBehind, mergeNow, mergeOnGitHub, cleanup), a review round counted
   *    (reviewRound, attemptRound, retryReviews, sweepReviews, reviewMore), a task deleted (deleteTask ×2), and a
   *    task's own settings written by a command that reports done (queue ×2, schedule ×2, setWorker, setPriority,
   *    setPriorityLevel, plan, pin).
   *  - soon (saveSoon): status lines (settleOne ×2, quiet, hold), stall checks (checkStalls), the wait reasons release
   *    restates across the line (release ×3), progress reports (report); a plain hold() is here too, but one carrying
   *    go text, a new task's reserved id or words just added to its brief writes now (see hold).
   *  - turn (save): the rest, written at the end of the turn as before (sweepGates, dropTaskGate, the constructor's
   *    migration, beginScheduled's wait, autoArchive, routeRecovered).
   */
  private save() {
    this.emit('changed')
    this.saveDirty = true
    if (this.saveFlushQueued) return
    this.saveFlushQueued = true
    queueMicrotask(() => {
      this.saveFlushQueued = false
      try {
        this.flush()
      } catch (e) {
        this.writeFailed(e)
      }
    })
  }

  /** a burst of status lines, stall checks and progress reports repeats no side effect if a hard kill loses one: one
   *  unref'd timer serves the whole burst. A durable transition never takes this path. */
  private saveSoon() {
    this.emit('changed')
    this.saveDirty = true
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      try {
        this.flush()
      } catch (e) {
        this.writeFailed(e)
      }
    }, this.saveAfter)
    this.saveTimer.unref?.()
  }

  /** a transition whose loss after a crash would repeat a side effect is on disk before the engine goes on */
  private saveNow() {
    this.saveDirty = true
    this.flush()
    this.emit('changed')
  }

  private writeFailed(e: unknown) {
    console.error(`shepherdr: could not write tasks.json: ${(e as Error).message}`)
  }

  /** write what changed, now; clears both the turn's microtask and the short timer (the microtask becomes a no-op) */
  flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (!this.saveDirty) return
    writeJson('tasks.json', this.data, this.dir, true)
    this.saveDirty = false
  }

  private proj(t: TaskRec): Space {
    const p = this.places.space(t.project)
    if (!p) throw new Error(`${t.id}: its project is gone`)
    return p
  }

  /** where its worktree belongs: its project's repo, and the name of the project's own space (worktrees.ts Home) */
  private homeOf(t: TaskRec) {
    const p = this.proj(t)
    return { repo: p.path, name: p.name }
  }

  private key(t: TaskRec) {
    return `${t.id}/Agent`
  }

  stop() {
    // a failed write at shutdown must not skip the rest of the stop (agents, usage, retries)
    try {
      this.flush()
    } catch (e) {
      this.writeFailed(e)
    }
    this.taskIds.close()
    clearTimeout(this.dueTimer)
    for (const x of this.later.values()) clearTimeout(x)
    for (const x of this.sweeps) clearTimeout(x)
  }

  /* ---------- status: from the agent alone ---------- */

  /** the one status the task list, the task's own chat, the place dots and the command all show */
  statusOf(t: TaskRec): TaskStatus {
    if (ended(t)) return 'done'
    // cut off by its provider, and the way back starts it again once its model answers and a slot is free: in line,
    // nothing of the human's to do (a start that went wrong on the way to its backup included)
    if (this.goesBack?.(t)) return 'queued'
    if (t.trouble) return 'need'
    // stopped (task stop, or the way on from a delete that was refused): its agent is closed and it is To do, whatever
    // card its chat still ends on, until something is written to it
    if (t.stopped) return 'todo'
    // it waits for its time, with no agent yet (task add --at/--in): never Needs you while it counts down
    if (t.scheduled) return 'scheduled'
    const key = this.key(t)
    const st = this.agents.status(key)
    // a start that stopped on a screen of its own (start.ts) waits on you as a menu does
    if (st === 'blocked' || this.chats.startMenuUp(key)) return 'need'
    const asks = this.asks(key)
    // a card asked in the turn running now is still yours; one asked before it began is answered by the work that went on
    const asked = asks && this.chats.asksInTurn(key)
    const working = st === 'working' || this.handing.has(t.id)
    // a card or question it waits on is yours until its agent is at work again, whatever its queue says. A card asked
    // before this turn began is answered by the work that went on only while it works: when the turn ends, an open
    // card is still a question. The stale round card is settled explicitly by review-more, not by counting turns —
    // a turn can begin with hidden news while the question is still open (SHE-201).
    if (asks && !working) return 'need'
    // queued: until they are all done, or one ends without being done (then it waits for you to decide)
    if (this.queued(t)) return this.halts(t).length ? 'need' : 'queued'
    // held until the machine has room
    if (this.holding(t)) return 'queued'
    // its agent starting, or reading its brief, is To do; one its go starts (a queued task's turn came) is at work
    if (t.todo || ((this.starting.has(t.id) || this.briefing.has(t.id)) && !t.going)) return 'todo'
    // on its way into main, nothing for you to do (a question or a card it asks now is handled above: then it needs you)
    // a merge stopped on a conflict is its agent's to rebase by hand: no merging meanwhile, its own status (subOf says so)
    if (t.reported && t.landing && t.landing.step !== 'rebase' && !asked) return 'merging'
    // at work, and never Needs you for a card it asked before this turn began
    if (working) return asked ? 'need' : 'work'
    // words wait for its agent, or it was written to just now: at work. Unless Shepherdr closed its agent (parked, stopped)
    // and nothing is starting it: it waits in line to start again, and is no run of its model's nor a slot of its space's
    // until its start takes one (a model that is full is refused it)
    if (this.agents.waiting(key).length || Date.now() - (this.wrote.get(t.id) ?? 0) < ANSWER_GRACE) return this.waitsToWake(t) ? 'queued' : 'work'
    if (t.reported) return 'ready'
    if (this.retrying(t)) return 'work'
    // its turn ended while work it started in the background (a subagent, a shell, a monitor) still runs and will wake
    // it: a pause, not a question, unless what it said last asks you something
    if (this.agents.background(key)) return 'work'
    // its turn ended (or it stopped) without reporting done: it waits for you
    return 'need'
  }

  /** the provider cut its last turn off and it will be told to carry on, or was just now */
  private retrying(t: TaskRec) {
    const r = this.mayRetry(this.key(t)) ? this.retry?.(this.key(t)) : undefined
    return !!r && !r.over && (!!r.due || Date.now() - (r.nudged ?? 0) < 60_000)
  }

  /** a task's agent the provider cut off may be told to carry on: not stopped, paused, waiting for a go, archived or
   *  finished since */
  mayRetry(key: string) {
    const t = this.task(key.split('/')[0])
    return !!t && key === this.key(t) && !t.stopped && !t.todo && !t.archived && !ended(t)
  }

  /** it asks you something: a choice card or the CLI's own question still open (facts, never a guess from its words) */
  private asks(key: string) {
    return !!(this.chats.openCard(key) || this.chats.openQuestion(key))
  }

  /**
   * the second line of a list row: what the status is about, in one short standard line, never the brief. While it
   * works, its agent's own status line (shepherdr status) takes its place on screen and in the CLI (source.ts).
   */
  subOf(t: TaskRec, status = this.statusOf(t), full = false, line?: StartLine): string {
    const key = this.key(t)
    // parked: its agent was closed by the idle sweep (SHE-72) — the row says so, not a wait that only its next
    // message answers. Anything with a reason of its own keeps it: a card it asked is still the thing to answer, and
    // why it went wrong, that its provider gave up or it signed out, an agent's own plain question, are the reasons
    // to read first
    const parked = this.agents.record(key)?.parked
    if (parked && status === 'need' && !ended(t) && !t.trouble && !this.reasonOf(key)) return `Parked ${ago(parked)} · a message starts it again`
    const s = (() => {
      // a few words, never the summary: that is in its chat's card
      if (status === 'done') return t.closed ? 'Nothing to merge' : 'Merged'
      // when it starts by itself: the countdown the screen keeps is its own
      if (status === 'scheduled' && t.scheduled) return startsLine(t.scheduled.at, Date.now(), this.zone())
      if (status === 'need' && (this.agents.status(key) === 'blocked' || this.asks(key) || this.chats.startMenuUp(key))) return this.reasonOf(key) ?? NEED.question
      // in line to go back to work: what it waits for, before what went wrong on its way to the backup
      const back = status === 'queued' ? this.goesBack?.(t) : undefined
      if (back) return back === 'slot' ? 'Waiting for a free slot to go back to work' : 'Waiting for its model to answer again'
      // its agent is closed and a message waits for it: it starts again once its model has room
      if (status === 'queued' && this.wakeWait(t)) {
        const room = this.roomWaits.get(t.id)
        return room ? `Waiting for a free slot of its model: ${waitShort(room.hold, (x) => this.places.shownName(x))}` : 'Waiting for its agent to start again'
      }
      if (t.trouble) return fitStatus(`Went wrong: ${t.trouble}`)
      // a To do row is its title alone
      if (status === 'todo') return ''
      if (status === 'queued') return this.holding(t) ? `${firstInLine(t) ? 'First in line · ' : ''}${this.heldLabel(t, full, line)}` : this.waitLine(t)
      if (status === 'need' && this.queued(t) && this.agents.status(key) !== 'blocked') return fitStatus(this.halts(t).join(' · '))
      if (status === 'need') return this.reasonOf(key) ?? NEED.reply
      // why its last merge stopped, while its agent is on it: a conflict to rebase by hand, or the gate's refusal
      // Shepherdr's own words, not an agent's line: the row's whole length (below), so the gate's line shows
      const stop = t.landing?.step === 'rebase' ? `Merge stopped on a conflict with ${t.base}: rebasing by hand` : t.mergeStop
      if (stop && status !== 'merging') return stop.replace(/\s+/g, ' ')
      if (status === 'ready') return 'Ready to merge'
      if (status === 'merging') return this.landingWords(t)
      if (this.handing.has(t.id) && t.tookOver) {
        const on = CLI_NAME[t.tookOver.to] ?? t.tookOver.to
        return fitStatus(`${on} ${t.tookOver.from === t.tookOver.to ? 'starts again' : 'takes over'}: ${t.tookOver.why}`)
      }
      const r = this.retry?.(key)
      // a CLI retrying inside its turn still says "working" to herdr: its row says what it waits for instead
      if (r?.inTurn && !r.over) return `${r.reason}, retrying (attempt ${r.attempt ?? 1})${r.next ? ` · next in ${inMins(r.next)}` : ''}`
      if (r?.due) return `${r.reason} · retry in ${inMins(r.due)}`
      return 'Working'
    })()
    // the title of a cut-short row keeps the whole line (full); a row's line is kept to 90 characters
    return s.length > 90 && !full ? `${s.slice(0, 89).trimEnd()}…` : s
  }

  /**
   * why its agent waits on you: a standard reason, or the agent's own question cut to a status line. From what the agent
   * reports (its hooks, its log, its cards), never a model's reading of it.
   */
  private reasonOf(key: string): string | undefined {
    const cut = this.retry?.(key)
    if (cut?.over) return fitStatus(cut.reason)
    // a start stopped on a screen of its own: what the CLI asks there, in its own words where it asks something
    if (this.chats.startMenuUp(key)) return fitStatus(this.chats.menu(key)?.title ?? '') || NEED.screen
    const said = this.agents.said(key)
    if (this.agents.status(key) === 'blocked') {
      if (said?.state === 'blocked') return said.kind === 'plan' ? NEED.plan : said.kind === 'question' ? (said.ask && fitStatus(said.ask)) || NEED.question : NEED.permission
      // a subagent of its own asks for a permission
      if (said?.helper) return NEED.permission
      const q = this.chats.openQuestion(key)
      if (q) return fitStatus(q.items[0]?.question ?? '') || NEED.question
      return loginGone(this.chats.menu(key)?.title) ? NEED.login : NEED.permission
    }
    const card = this.chats.openCard(key)
    if (card) return card === 'plan' ? NEED.plan : fitStatus(this.chats.openCardTitle(key) ?? '') || NEED.question
    const question = this.chats.openQuestion(key)
    if (question) return fitStatus(question.items[0]?.question ?? '') || NEED.question
    const last = this.chats.lastReply(key)
    if (said?.kind === 'auth' || loginGone(last)) return NEED.login
    return askOf(last)
  }

  /** settle one task, then the tasks queued after others: what it did may be what one of them waits for */
  private settle(t: TaskRec) {
    // a task that just ended leaves its numbers for Settings → Models → Ranking
    if ((t.merged || t.closed) && t.doneAt !== undefined) this.recordFinishedEval(t)
    if (!this.atReviewStep(t)) this.endReview(t.id)
    this.settleOne(t)
    this.recheck()
    // what it did may free room for a held one
    this.release()
  }

  /** tell coordinators and the screen when the status changed; a card when it now waits on you or is done */
  private settleOne(t: TaskRec) {
    const status = this.statusOf(t)
    this.pace(t, status)
    if (status === t.told) return this.emit('changed')
    // archived: put away quietly, no card, news or alert
    if (t.archived) return this.quiet(t, status)
    const before = t.told
    t.told = status
    const sub = this.subOf(t, status)
    // a task from before this was told: what it shows now is where it starts, not news
    if (before === undefined) {
      t.posted = `${status}|${sub}`
      return this.saveSoon()
    }
    t.updated = Date.now()
    // back at work: the next time it waits is news again, even with the same words
    if (status === 'work') t.posted = undefined
    if (status === 'need' || status === 'ready') {
      const key = `${status}|${sub}`
      if (t.posted !== key) {
        t.posted = key
        this.emit('card', t, status, sub)
        this.emit(
          'news',
          t.project,
          `${t.id} ${status === 'ready' ? `is ready to merge${t.said ? `: ${t.said}` : ''}${factsOf(t) ? ` (Facts: ${factsOf(t)})` : ''}` : `needs you: ${sub}`}`,
          status === 'ready' ? 'ready' : 'need',
          { task: t.id, event: status === 'ready' ? 'ready' : 'needs-you' },
        )
      }
    }
    if (status === 'done' && before !== 'done') {
      // what still waits for its agent is of no use to a task that ended: never to go in to an agent started again later
      this.agents.dropWaiting((key) => key.split('/')[0] === t.id)
      // a pending move of its agent onto its priority's models is over with the task
      delete t.levelMove
      t.posted = `done|${sub}`
      this.emit('card', t, status, sub)
      this.emit('news', t.project, `${t.id} ${t.closed ? `is done, nothing to merge${t.said ? `: ${t.said}` : ''}` : 'was merged'}`, 'done', { task: t.id, event: t.closed ? 'closed' : 'merged' })
    }
    this.saveSoon()
  }

  /** its report follows its status: its clock stops while it waits on you, and the report goes once its job is over */
  private pace(t: TaskRec, status: TaskStatus) {
    const r = t.report
    if (!r) return
    if (status === 'need') r.pausedAt ??= Date.now()
    else if (status !== 'work') t.report = undefined
    else if (r.pausedAt) {
      r.at += Date.now() - r.pausedAt
      r.pausedAt = undefined
    }
  }

  /** what it shows now is taken as told and posted: nothing about it is news */
  private quiet(t: TaskRec, status = this.statusOf(t)) {
    t.told = status
    t.posted = `${status}|${this.subOf(t, status)}`
    this.saveSoon()
  }

  /** a turn that ends may be followed at once by the next: wait a moment before telling anyone it waits */
  private settleSoon(t: TaskRec, ms = 4000) {
    clearTimeout(this.later.get(t.id))
    this.later.set(
      t.id,
      setTimeout(() => {
        this.later.delete(t.id)
        const t2 = this.task(t.id)
        if (t2) this.settle(t2)
      }, ms),
    )
  }

  /**
   * Keeps a finished task's record for Settings → Models → Ranking (eval-ledger.ts): what its model was judged on, as the
   * task, its agent's record and its chat's log hold it. A task recorded already is left as it is, so a restart or a sweep
   * never counts it twice.
   */
  private recordFinishedEval(t: TaskRec) {
    const evals = this.evals
    if (!evals || evals.taskOf(t.id)) return
    const chat = this.key(t)
    const rec = this.agents.record(chat)
    // the model it started on: its own, kept after a takeover or a restart moved the agent's record to another
    const started = t.agent ?? rec
    if (!started) return
    const primaryKey = modelKey(started.kind, started.model)
    const primaryEffort = started.effort ?? rec?.effort
    const finishedKey = rec ? modelKey(rec.kind, rec.model) : primaryKey
    const live = evals.chatActivity(chat)
    const usage = this.usage?.chatUsage(chat)
    // a chat the usage ledger pruned counts nothing: no tokens, calls or cost at all, never a zero that would skew a median
    const called = live && live.calls > 0 ? live : usage && usage.calls > 0 ? usage : undefined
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
    const rating = evals.ratingOf(t.id)
    const wallMs = t.reportedAt !== undefined && rec?.started !== undefined && t.reportedAt >= rec.started ? t.reportedAt - rec.started : undefined
    const record: EvalTaskRecord = {
      id: t.id,
      title: t.title,
      space: t.project.split(':')[2] ?? '~',
      created: t.created,
      ...(rec?.started !== undefined ? { started: rec.started } : {}),
      ...(t.reportedAt !== undefined ? { reportedAt: t.reportedAt } : {}),
      doneAt,
      outcome: t.merged ? 'merged' : 'closed',
      primaryKey,
      ...(primaryEffort ? { primaryEffort } : {}),
      models: live?.models ?? [],
      switched: !!t.tookOver || !!t.onBackup || finishedKey !== primaryKey,
      ...(t.tookOver ? { tookOverFrom: primaryKey, tookOverWhy: t.tookOver.why } : {}),
      onBackup: !!t.onBackup,
      reviews: Math.max(0, reviewCount - (t.rebaseReviews ?? 0) - lostReviews),
      rebaseReviews: t.rebaseReviews ?? 0,
      lostReviews,
      reviewsAdded: t.reviewsAdded ?? 0,
      unreviewed: !!t.unreviewed,
      stalled: !!t.stalled,
      trouble: !!t.trouble,
      ...gateCounts(t.id, evals.readGateLedger(join(this.dir, 'gates'))),
      advisorCalls: this.adviceCount?.(chat) ?? 0,
      humanTurns: live?.humanTurns ?? 0,
      ...(live && live.activeMs > 0 ? { activeMs: live.activeMs } : {}),
      ...(wallMs !== undefined ? { wallMs } : {}),
      ...(called ? { tokens: called.tokens, calls: called.calls } : {}),
      ...(called?.cost !== undefined ? { cost: called.cost } : {}),
      reviewerRuns,
      ...(rating ? { rating } : {}),
    }
    evals.recordTask(record)
  }

  /* ---------- the view the screen draws ---------- */

  /** what a task's agent runs on now, while its process is up: its provider, model and effort as its record keeps them
   *  (keyOf: kind/model, the model "default" while its CLI picks it); nothing while it has no agent up */
  private runOf(key: string): { run?: TaskRun } {
    const rec = this.agents.record(key)
    if (!rec || this.agents.status(key) === 'gone') return {}
    const model = keyOf(rec.kind, rec.model)
    const provider = model.slice(0, model.indexOf('/'))
    const id = model.slice(provider.length + 1)
    return { run: { provider, providerName: providerName(provider), model: id === 'unknown' ? 'default' : id, ...(rec.effort ? { effort: rec.effort } : {}) } }
  }

  view(t: TaskRec, line?: StartLine): Task {
    const status = this.statusOf(t)
    const key = this.key(t)
    const rec = this.agents.record(key)
    const raised = raisedLevelOf(t.priorityLevel)
    // a task with no agent yet (one for a time) shows the CLI its priority starts it on
    const cli = CLI_NAME[rec?.kind ?? t.agent?.kind ?? (raised ? this.settings.harness('task', this.nameOf(t), raised).kind : '')] ?? this.settings.get('task.agent', this.nameOf(t))
    const sub = this.subOf(t, status, false, line)
    // a row's line may be cut short: its title names what the line says in full (a held task's whole chain)
    const longSub = this.subOf(t, status, true, line)
    const doneAt = status === 'done' ? (t.doneAt ?? t.updated) : undefined
    const usage = this.usage?.chatUsage(key)
    const rating = this.evals?.ratingOf(t.id)
    const level = raisedLevelOf(t.priorityLevel)
    return {
      id: t.id,
      ...(usage?.calls ? { usage } : {}),
      ...(rating ? { rating } : {}),
      name: t.title,
      status,
      place: t.project,
      sub,
      ...(longSub !== sub ? { subTitle: longSub } : {}),
      age: age(t.archived ?? doneAt ?? (status === 'todo' || status === 'scheduled' ? t.created : t.updated)),
      doneAt,
      branch: t.branch,
      base: t.base,
      pr: t.pr,
      plan: t.plan,
      agent:
        rec || t.worktree
          ? { chat: key, role: 'Agent', cli, status, age: age(rec?.started ?? t.updated), note: sub, running: !t.stopped && this.agents.status(key) !== 'gone', ...this.runOf(key) }
          : undefined,
      desc: t.desc || 'No brief yet.',
      said: t.said,
      facts: factsOf(t),
      state: t.archived
        ? `Archived · ${ago(t.archived)}`
        : status === 'todo'
          ? `To do · added ${ago(t.created)}`
          : status === 'scheduled'
            ? `Scheduled · added ${ago(t.created)}`
            : t.closed
              ? `Done · nothing to merge · ${ago(doneAt ?? t.updated)}`
              : status === 'done'
                ? `Done · merged ${ago(doneAt ?? t.updated)}`
                : `${STATE[status]} · ${ago(doneAt ?? t.updated)}`,
      on: cli,
      created: `${clock(t.created)} by ${t.by}`,
      after: this.queued(t) ? this.open(t) : undefined,
      scheduled: t.scheduled?.at,
      outcome: this.outcomeOf(t),
      archived: t.archived,
      pinned: t.pinned,
      ...(level ? { priorityLevel: level } : {}),
      ...(t.levelMove ? this.moveView(t) : {}),
      // waiting out the provider, or a backup taking over: that line shows, not what its agent last reported
      report: this.retrying(t) || this.handing.has(t.id) ? undefined : reportOf(t.report, status),
    }
  }

  /* ---------- stalled ---------- */

  /**
   * Working tasks that went quiet (no sign of life for STALL_QUIET) or ran far past the time their agent said was left:
   * news for their coordinator, once per stall. Only time and liveness, which agents can't see of themselves: what to
   * do about it is the coordinator's call.
   */
  checkStalls(now = Date.now()) {
    for (const t of this.tasks) {
      if (t.archived || t.paused || this.statusOf(t) !== 'work' || this.retrying(t) || this.handing.has(t.id)) continue
      const life = this.lifeOf(t)
      const r = t.report
      // shown life since: its next stall is news again
      if (t.stalled?.life !== undefined && life > t.stalled.life) t.stalled.life = undefined
      const quiet = now - life >= STALL_QUIET && t.stalled?.life === undefined
      const over = r?.left !== undefined && r.at !== t.stalled?.over && now - r.at > (r.left + Math.max(r.left, 20)) * 60_000
      if (!quiet && !over) continue
      t.stalled = { life: quiet ? life : t.stalled?.life, over: r?.at }
      const mins = Math.max(0, Math.round((now - (quiet ? life : r!.at + r!.left! * 60_000)) / 60_000))
      this.emit('card', t, 'work', quiet ? `may be stuck: quiet for ${mins}m` : `may be stuck: ${mins}m past its time left`)
      this.emit('news', t.project, this.stallLine(t, now, quiet ? life : undefined), 'stalled', { task: t.id, event: 'stalled' })
      this.saveSoon()
    }
  }

  /** its last sign of life: its status changed, it was written to or reported, its hooks or its CLI's log moved */
  private lifeOf(t: TaskRec) {
    const key = this.key(t)
    const logs = (this.agents.record(key)?.logs ?? []).slice(-2).map((p) => {
      try {
        return statSync(p).mtimeMs
      } catch {
        return 0
      }
    })
    return Math.max(t.updated, this.wrote.get(t.id) ?? 0, this.heard.get(t.id) ?? 0, this.agents.said(key)?.at ?? 0, ...logs)
  }

  /** what Shepherdr saw of a stall: how long quiet (or past its estimate), its last status line, whether its agent runs */
  private stallLine(t: TaskRec, now: number, quietSince?: number) {
    const key = this.key(t)
    const mins = (ms: number) => `${Math.max(0, Math.round(ms / 60_000))}m`
    const r = t.report
    const bg = this.agents.status(key) !== 'working' && this.agents.background(key)
    const ran = { agents: 'a subagent', shells: 'a shell', servers: 'a server' }
    const why =
      quietSince === undefined
        ? `it has worked ${mins(now - r!.at)} since its agent said ${r!.left}m were left`
        : bg
          ? `its agent's turn ended while ${ran[bg]} it started runs on, and nothing has changed for ${mins(now - quietSince)}`
          : `its agent shows as working, but nothing has changed for ${mins(now - quietSince)}: no new output, status report or commit`
    const heard = this.heard.get(t.id)
    const last = r ? `Its last status: "${r.msg}", ${r.progress}% done${heard ? `, ${mins(now - heard)} ago` : ''}` : 'It has reported no status'
    const info = this.agents.info(key)
    const alive = !info ? 'herdr shows no pane for its agent' : info.agent ? 'its agent process is running' : 'herdr sees no agent CLI running in its pane'
    return `${t.id} may have stalled: ${why}. ${last}; ${alive}. Nudge it (shepherdr task tell ${t.id} "…"), stop it, or tell the human`
  }

  /* ---------- queued after other tasks ---------- */

  /** it waits for other tasks (a stopped task waits for nothing until it is written to again) */
  private queued(t: TaskRec) {
    return !!t.after?.length && !ended(t) && !t.stopped
  }

  /**
   * How many open tasks wait for each task through --after, directly or through other waiting tasks, for the tasks that have
   * any (shepherdr task show and task list --json say it, so a coordinator sees that one blocks others). A task counts while it
   * waits: not Done, stopped or archived, and not yet freed of what it waited for. Only this machine's tasks are read: one on
   * another machine names this one as machine:ID there, and a Done task blocks none.
   */
  waitingBehind(): Map<string, number> {
    const behind = new Map<string, TaskRec[]>()
    for (const w of this.tasks) {
      if (!this.queued(w) || w.archived) continue
      for (const ref of w.after ?? []) {
        const [machine, id] = splitRef(ref)
        if (!machine) behind.set(id.toUpperCase(), [...(behind.get(id.toUpperCase()) ?? []), w])
      }
    }
    const out = new Map<string, number>()
    for (const t of this.tasks) {
      if (ended(t) || !behind.has(t.id.toUpperCase())) continue
      const seen = new Set<string>([t.id])
      const todo = [t.id]
      for (let id = todo.pop(); id !== undefined; id = todo.pop())
        for (const w of behind.get(id.toUpperCase()) ?? []) {
          if (seen.has(w.id)) continue
          seen.add(w.id)
          todo.push(w.id)
        }
      out.set(t.id, seen.size - 1)
    }
    return out
  }

  /** how it ended, for a task queued after it: merged, or closed with nothing to merge, is done */
  outcomeOf(t: TaskRec): Task['outcome'] {
    if (ended(t)) return 'done'
    if (t.trouble) return 'failed'
    if (t.stopped) return 'stopped'
  }

  private depState(ref: string): DepState {
    const [machine, id] = splitRef(ref)
    if (machine) {
      const x = this.peerTask?.(machine, id)
      if (x === 'away') return 'away'
      if (!x || x === 'unknown') return 'gone'
      return x.outcome ?? (x.status === 'done' ? 'done' : 'open')
    }
    const d = this.task(id)
    if (!d || (!ended(d) && !this.places.space(d.project))) return 'gone'
    return this.outcomeOf(d) ?? 'open'
  }

  /** the tasks it still waits for */
  private open(t: TaskRec) {
    return (t.after ?? []).filter((ref) => this.depState(ref) !== 'done')
  }

  /** why it can't go on by itself: a task it waits for was stopped, went wrong or is gone */
  private halts(t: TaskRec) {
    const why: Partial<Record<DepState, string>> = { stopped: 'was stopped', failed: 'went wrong', gone: 'is gone' }
    return (t.after ?? []).flatMap((ref) => {
      const w = why[this.depState(ref)]
      return w ? [`${ref} ${w}`] : []
    })
  }

  /** a queued task's line: what it still waits for ("After SHE-12, SHE-13"), and a machine that can't be reached */
  private waitLine(t: TaskRec) {
    const open = this.open(t)
    const away = [...new Set(open.filter((ref) => this.depState(ref) === 'away').map((ref) => splitRef(ref)[0]))]
    return `After ${open.join(', ')}${away.length ? ` · can't reach ${away.join(', ')}` : ''}`
  }

  /**
   * Queued tasks: each whose tasks are all done is told to go; the rest show what they wait for, or that one of them
   * ended without being done (then it waits for you).
   */
  recheck() {
    if (this.checking) return
    this.checking = true
    try {
      // the line's order (first in line, then the space's place, then how long it waited), so that several tasks freed at
      // once ask for the machine in the order they would start: the first in line takes the one start machine.startEvery
      // allows, and the others join the line behind it
      const byPlace = placeOrder((space) => this.settings.spacePriority(space))
      const name = (t: TaskRec) => this.nameOf(t) ?? ''
      const waiting = this.tasks.filter((t) => this.queued(t) && !t.scheduled).sort((a, b) => Number(firstInLine(b)) - Number(firstInLine(a)) || byPlace(name(a), name(b)) || a.created - b.created)
      // a task still waiting for its time is no queued task yet: it starts when it is due, then waits for the machine
      for (const t of waiting) {
        if (!this.open(t).length) this.goWhenRoom(t, goLine(t.after!, this.notes(t.after!)), `${t.after!.join(', ')} ${t.after!.length === 1 ? 'is' : 'are'} done`)
        else if (this.statusOf(t) !== t.told) this.settleOne(t)
      }
    } finally {
      this.checking = false
    }
  }

  /**
   * After a start: a go that never reached its agent (a restart cut it off) is sent again; then the queue is checked. Only a
   * go from before this start: one given since (its task written to in this run, or starting or handed over now) is on its
   * way already, its agent perhaps still coming up, and sent again it would go in twice.
   */
  resumeQueue() {
    const since = (t: TaskRec) => this.wrote.has(t.id) || this.starting.has(t.id) || this.handing.has(t.id)
    for (const t of this.tasks.filter((t) => t.going && !since(t) && !ended(t) && !t.stopped && this.agents.status(this.key(t)) !== 'working'))
      this.agents.send(this.key(t), hidden(t.going!, 'go'), { ensure: this.starter(t) }).catch(() => undefined)
    this.recheck()
  }

  /** what each task it waited for said when it was done */
  private notes(refs: string[]) {
    return refs.flatMap((ref) => {
      const [machine, id] = splitRef(ref)
      const x = machine ? this.peerTask?.(machine, id) : this.task(id)
      if (!x || typeof x === 'string') return []
      return x.said ? [`${ref} (${'title' in x ? x.title : x.name}): ${x.said}`] : []
    })
  }

  /** a task whose agent has its brief already: it was started once (a worktree, or an agent's record). One that was not
   *  reads Settings from its brief when it starts, so its brief is all that changes */
  private hasBrief(t: TaskRec) {
    return !!t.worktree || !!this.agents.record(this.key(t))
  }

  /** the reviewer line a waiting task's agent is still to hear (retuneReviewers), taken: it goes in once, with the
   *  message that reaches the agent next */
  private takeNote(t: TaskRec) {
    const note = t.reviewerNote
    t.reviewerNote = undefined
    return note
  }

  /** the go: its agent hears it (hidden from the chat, where a small card says why it started) and starts on the work */
  private go(t: TaskRec, text: string, why: string, plain = false) {
    // a server that may start no agent spends none of its queue on one: the task says why instead
    if (!launchesAgents()) {
      t.trouble = troubleOf(refusedLaunch(this.key(t)))
      this.settle(t)
      return
    }
    // archived while it waited: it starts work, so it shows again
    if (t.archived) this.unarchive(t.id)
    t.after = undefined
    t.held = undefined
    t.todo = undefined
    t.reported = false
    this.briefing.delete(t.id)
    // a coordinator's own words go in as they are, and are not sent again after a restart
    // a reviewer Settings changed while it waited goes in with the go, once (its agent read the brief before)
    const reviewer = this.takeNote(t)
    t.going = plain ? undefined : [text, reviewer].filter(Boolean).join('\n\n')
    this.wrote.set(t.id, Date.now())
    const key = this.key(t)
    const id = `go:${t.id}:${Date.now()}`
    this.chats.post(key, { id, card: { id, task: t.id, status: 'work', text: `started: ${why}` } })
    this.saveNow()
    // its agent hears it: one that never started (a scheduled task whose time came while it waited for another) is
    // started first by `ensure`, and gets the go as its first message after the brief (starter). One waiting in a
    // worktree it already has is brought up to its base first, and the go says how (launch does it for one whose agent
    // is gone)
    const go = plain ? text : hidden(text, 'go')
    const send = (more?: string) => this.agents.send(key, [go, more, reviewer].filter(Boolean).join('\n\n'), { ensure: this.starter(t) }).catch(() => undefined)
    // started now on a worker of your choosing while its agent waited: on that one first (its restart brings it up to
    // its base), then the go
    const to = t.switchTo
    t.switchTo = undefined
    // (a worktree a stop put away is made again by its launch)
    if (to && t.worktree)
      void this.restart(t.id, to).then(
        () => send(),
        () => send(),
      )
    else if (t.worktree && existsSync(t.worktree) && this.agents.status(key) !== 'gone')
      void this.freshen(t).then(
        (moved) => send(moved),
        () => send(),
      )
    else void send()
    this.settleOne(t)
    this.settleSoon(t, ANSWER_GRACE + 500)
  }

  /**
   * What a task waits for, as written ("SHE-12", "she-12", "vm-str:SHE-12"), checked: each one there, never itself, and
   * no circle (SHE-3 waits for SHE-5, which waits for SHE-3). Kept by their ids as shown.
   */
  checkAfter(self: string | undefined, refs: string[]): string[] {
    const out: string[] = []
    for (const raw of refs.flatMap((r) => r.split(/[\s,]+/)).filter(Boolean)) {
      const [machine, id] = splitRef(raw)
      let ref: string
      if (machine) {
        if (!this.peerTask) throw new Error(`${raw}: only the main machine sees other machines' tasks, so only its tasks can wait for them`)
        const x = this.peerTask(machine, id)
        if (x === 'unknown') throw new Error(`${raw}: no machine called ${machine}`)
        if (x === 'away') throw new Error(`${raw}: can't reach ${machine} right now, so it can't be checked; try again later`)
        if (!x) throw new Error(`${raw}: ${machine} has no task ${id}`)
        ref = `${machine}:${x.id}`
      } else {
        const d = this.task(id)
        if (!d) throw new Error(`No task ${id}`)
        if (self && d.id.toUpperCase() === self.toUpperCase()) throw new Error(`${d.id} can't wait for itself`)
        ref = d.id
      }
      if (!out.includes(ref)) out.push(ref)
    }
    if (self)
      for (const ref of out) {
        const loop = this.circle(self, ref, [self])
        if (loop) throw new Error(`That would wait in a circle: ${loop.join(' → ')}`)
      }
    return out
  }

  /** the path back to `self` through what `ref` waits for in turn, if there is one */
  private circle(self: string, ref: string, path: string[]): string[] | undefined {
    if (splitRef(ref)[0]) return undefined
    const d = this.task(ref)
    if (!d) return undefined
    if (d.id.toUpperCase() === self.toUpperCase()) return [...path, d.id]
    if (path.includes(d.id)) return undefined
    for (const next of this.queued(d) ? d.after! : []) {
      const loop = this.circle(self, next, [...path, d.id])
      if (loop) return loop
    }
  }

  /**
   * Queue a task after others, change what it waits for, or (none) clear it. Its agent is told: to hold on (it may be
   * at work), what it waits for now, or to go. `self`: its own agent asked, and needs no message for it.
   */
  queue(id: string, refs: string[], opts: { self?: boolean } = {}): { queued: string[]; went?: boolean } {
    const t = this.req(id)
    if (ended(t)) throw new Error(`${t.id} is Done already (${t.closed ? 'nothing to merge' : 'merged'})`)
    const after = this.checkAfter(t.id, refs)
    // one still waiting for its time keeps it: only what it waits for changes, and at its time it starts once those are done
    if (t.scheduled) {
      const open = after.filter((ref) => this.depState(ref) !== 'done')
      t.after = open.length ? open : undefined
      this.saveNow()
      this.settleOne(t)
      return { queued: open }
    }
    const was = this.queued(t) ? t.after! : []
    const open = after.filter((ref) => this.depState(ref) !== 'done')
    if (!open.length) {
      if (!was.length) return { queued: [] }
      if (after.length) this.goWhenRoom(t, goLine(after, this.notes(after)), `${after.join(', ')} ${after.length === 1 ? 'is' : 'are'} done`)
      else this.goWhenRoom(t, goLine(was, [], true), `no longer waits for ${was.join(', ')}`)
      return { queued: [], went: true }
    }
    t.after = after
    t.stopped = undefined
    clearTimeout(this.later.get(t.id))
    const key = this.key(t)
    const cid = `queued:${t.id}:${Date.now()}`
    this.chats.post(key, { id: cid, card: { id: cid, task: t.id, status: 'queued', text: `queued after ${open.join(', ')}` } })
    this.saveNow()
    if (!opts.self && this.agents.status(key) !== 'gone')
      this.agents.send(key, hidden(queuedLine(open, was.length ? 'changed' : 'later', t.id), 'queue'), { ensure: this.starter(t) }).catch(() => undefined)
    this.settleOne(t)
    return { queued: open }
  }

  /* ---------- room on this machine ---------- */

  /** held until this machine has room (and nothing it waits for is still open) */
  private holding(t: TaskRec) {
    return !!t.held && !ended(t) && !t.stopped && !this.queued(t)
  }

  /**
   * A task that holds one of the machine's slots: at work, on its way to it, or waiting on you with its agent there. One
   * that asks you something keeps its slot, as upstream counts every task with a live agent (3.x queueReason): your
   * answer, the advisor's or its coordinator's takes it back to work without going past the limit (it once read 12 of
   * 10 working, the tasks answered after others had taken their slots).
   */
  private busy(t: TaskRec) {
    if (ended(t) || t.archived || t.stopped || this.holding(t) || !this.places.space(t.project)) return false
    // in line for its merge, or in its gate: its repo's merges go one at a time already, so no slot of the machine's
    if (t.landing?.step === 'queue' || t.landing?.step === 'gate') return false
    // a go sent just now counts before its agent is seen at work; one left from long ago (its agent gone) doesn't
    const going = !!t.going && Date.now() - (this.wrote.get(t.id) ?? 0) < BRIEF_WAIT
    if (this.starting.has(t.id) || going || (this.briefing.has(t.id) && !t.todo)) return true
    const st = this.statusOf(t)
    return st === 'work' || (st === 'need' && this.waitsOnYou(t))
  }

  /** it needs you and its agent is there to go on once you answer: not one whose start went wrong, that waits on a task
   *  it is queued after, whose agent is gone, or that its provider cut off (the way back brings that one, at a free slot) */
  private waitsOnYou(t: TaskRec) {
    const key = this.key(t)
    return !!t.worktree && !t.trouble && !this.queued(t) && this.agents.status(key) !== 'gone' && !this.retry?.(key)?.over
  }

  /** how many of the machine's slots are taken now: tasks at work, and the ones waiting on you with their agent there */
  working() {
    return this.tasks.filter((t) => this.busy(t)).length
  }

  /** of the machine's working tasks, how many belong to one space (its key, as its settings name it) */
  workingIn(space: string, pass?: Pass) {
    if (!pass) return this.tasks.filter((t) => this.nameOf(t) === space && this.busy(t)).length
    let n = pass.inSpace.get(space)
    if (n === undefined) {
      n = this.tasks.filter((t) => this.nameOf(t) === space && this.busy(t)).length
      pass.inSpace.set(space, n)
    }
    return n
  }

  /** of those, how many wait on you */
  waitingOnYou() {
    return this.tasks.filter((t) => this.busy(t) && this.statusOf(t) === 'need').length
  }

  /** the slots in words: "7 of 10 working", and how many of them wait on you ("10 of 10 working, 3 of them waiting on
   *  you") */
  slotsWords(max = this.settings.machine().max) {
    const waiting = this.waitingOnYou()
    return `${this.working()}${max === null ? '' : ` of ${max}`} working${waiting ? `, ${waiting} of them waiting on you` : ''}`
  }

  /** whether one more task may start now (this one, when one is named), and if not, why: its slots are all taken, the
   *  machine is too loaded, its space waits for its models (startsWait), or its space's own cap is full (spaceCap) */
  room(t?: TaskRec): { why?: HeldWhy } {
    const l = this.settings.machine()
    // 0 is a limit of its own: this machine starts no task (off, no cap, is null and reads none)
    if (l.max === 0) return { why: 'zero' }
    if (l.max !== null && this.working() >= l.max) return { why: 'slots' }
    const m = this.machine?.()
    // one first in line goes past the machine's load and pressure, and ahead of the cut-off tasks' way back; never past
    // a herdr that doesn't answer, nor its space's models all out (it would only be cut off)
    if (m && (!m.herdr || (m.busy && !(t && firstInLine(t))))) return { why: 'machine' }
    if (!t) return {}
    const w = this.ownWait(t)
    return w ? { why: w } : {}
  }

  /**
   * Why a task cannot start for its own reasons — its space's models all ran out, its space's cap (space.maxTasks) is
   * full, its own model's cap is, or every model it may use is blocked — and none when its own limits leave it room. The
   * machine's own room is room's. release() steps over a task held by one of these, so the tasks behind it start in the
   * same pass, and the line counts only the ones that could start.
   */
  private ownWait(t: TaskRec, pass?: Pass): HeldWhy | undefined {
    const w = this.startsWait?.(t)
    if (w && !(w === 'resume' && firstInLine(t))) return w
    const cap = this.spaceCap(t, pass)
    if (cap && cap.max === 0) return 'spaceZero'
    if (cap && cap.working >= cap.max) return 'space'
    const c = this.taskChoice(t, [], pass)
    return 'wait' in c ? (blockedOnly(c) ? 'blocked' : 'model') : undefined
  }

  /** the model a task's agent runs on, as its usage is kept (keyOf): its live agent's model, else the one it starts on
   *  (its own agent, or Settings' task agent) */
  modelOfTask(t: TaskRec): string {
    const key = this.key(t)
    const rec = this.agents.record(key)
    if (rec && this.agents.status(key) !== 'gone') return keyOf(rec.kind, rec.model)
    const h = t.agent ?? this.settings.harness('task', this.nameOf(t), priorityLevelOf(t.priorityLevel))
    return keyOf(h.kind, h.model)
  }

  /**
   * The runs that hold a slot of models.maxAtOnce on this machine now (choose.ts counts them, each under its space): the
   * starts and switches on their way (claim), on the model they go to; the tasks that hold a slot, each on the model it
   * runs; every agent at work right now, a task's whatever its step (merging, reported, queued) and a coordinator's; and the
   * leases (lease). Each chat counts once. `except`: the chat that is choosing (a task's id, or a coordinator's key), which
   * does not count against itself; `plus`: runs started in the same pass
   */
  runs(except?: string, plus: Run[] = [], pass?: Pass): Run[] {
    const all = pass ? (pass.runs ??= this.runMap()) : this.runMap()
    const mine = (chat: string, r: Run) => except !== undefined && (chat === except || r.id === except)
    return [...[...all].filter(([chat, r]) => !mine(chat, r)).map(([, r]) => r), ...this.leased.values(), ...plus]
  }

  /** the runs of runs() that are not the one choosing: each chat's once (choose.ts), with no leases */
  private runMap(): Map<string, Run> {
    const out = new Map<string, Run>()
    for (const [chat, r] of this.claims) out.set(chat, r)
    for (const t of this.tasks) {
      const chat = this.key(t)
      if (!out.has(chat) && this.busy(t)) out.set(chat, { key: this.modelOfTask(t), space: this.nameOf(t) ?? '', role: 'task', id: t.id })
    }
    for (const [chat, r] of Object.entries(this.agents.records)) {
      if (out.has(chat) || this.agents.status(chat) !== 'working') continue
      // a task's agent at work counts on its model at any step of its task (rebasing its merge, reported, queued), but not
      // while it only waits on Shepherdr (in line for its merge, or in its gate: its command runs, not its model), nor once
      // the task is done or archived (its agent is being closed); a chat of no task of this machine's is none
      const t = chat.includes('/') ? this.task(chat.split('/')[0]) : undefined
      if (chat.includes('/') && (!t || this.key(t) !== chat || ended(t) || t.archived || t.landing?.step === 'queue' || t.landing?.step === 'gate')) continue
      out.set(
        chat,
        t
          ? { key: keyOf(r.kind, r.model), space: this.nameOf(t) ?? '', role: 'task', id: t.id }
          : { key: keyOf(r.kind, r.model), space: this.places.space(chat)?.name ?? '~', role: 'coordinator', id: chat },
      )
    }
    return out
  }

  /** a start or a switch is on its way to a model: its run counts there from now (runs), until unclaim once its agent is
   *  there (or it did not start). `chat`: its chat's key (a task's ID/Agent, a coordinator's place id) */
  claim(chat: string, run: Run) {
    this.claims.set(chat, run)
  }

  /** the start or switch claimed for a chat is over */
  unclaim(chat: string) {
    this.claims.delete(chat)
  }

  /** what keeps one more agent of a space off a model now under the caps: its entries that are blocked (0 allowed) or full,
   *  or none when it has room. Out is not looked at: this is for a start on a model already chosen (a restart by hand, a
   *  relaunch, the way back), whose provider is the chooser's to judge, and so is the quota switch (`quota` off): only a
   *  coordinator's way back asks for it (strict), so it is not sent back to a provider at its switch point. `except`: the
   *  chat that starts, not counted against itself (a task's id, or a coordinator's key) */
  capHold(space: string, key: string, except?: string, quota: 'strict' | 'off' = 'off'): Blocked<null>[] | undefined {
    const c = this.decide<null>(space, [{ harness: null, key }], except, [], undefined, quota)
    return 'wait' in c ? c.wait : undefined
  }

  /** a cap that keeps an agent off its model, in words for a refusal or a card: `spark is at its limit (4 of 4 at once)`,
   *  or that it is blocked (0 allowed) */
  capHoldWords(hold: Blocked<null>[]): string {
    return hold.map((b) => capWords(b as Blocked<unknown>, (x) => this.places.shownName(x))).join('; ')
  }

  /** a new run the caps refuse, in words: what holds its model, and what to do (`Not started: spark is at its limit (4 of 4
   *  at once): wait for a free slot, or pick another model.`) */
  capRefusal(verb: 'Not started' | 'Not restarted' | 'Not moved', hold: Blocked<null>[]): string {
    const b = allBlocked(hold) ? blockedWords(hold) : undefined
    return `${verb}: ${this.capHoldWords(hold)}: ${b ? `${b.fix}${b.at}` : 'wait for a free slot, or pick another model'}.`
  }

  /**
   * A headless run (the advisor's answer, a reviewer's round) holds a slot of models.maxAtOnce while it runs: lease it
   * before it starts, unlease it when it ends. It counts like a task's run, on its model key and its space, toward the
   * machine's total and its space's own sub-limit (runs). `key`: the model key it runs on (keyOf).
   */
  lease(id: string, role: 'advisor' | 'reviewer', key: string, space: string) {
    this.leased.set(id, { key, space, role, id })
  }

  /** the lease a headless run took is over (it ended, or it did not start) */
  unlease(id: string) {
    this.leased.delete(id)
  }

  /** a chain's items as the core reads them: each with its model key, and out when its provider is out now (outNow) */
  chainOptions<T extends { h: Harness; allow?: true }>(items: T[]): Option<T>[] {
    return items.map((harness) => {
      const key = keyOf(harness.h.kind, harness.h.model)
      const out = this.outNow?.(key)
      return { harness, key, label: chainWords(harness.h), ...(harness.allow ? { allow: true as const } : {}), ...(out ? { out } : {}) }
    })
  }

  /** the choice among a role's options for a space, under the caps as they are now (choose.ts). `except`: a task's own run,
   *  `plus`: the runs a pass has started already, `pass`: the line computation the runs are read once for. `quota`: how the
   *  quota switch counts: for a new start (new: an entry at the space's threshold is skipped, and where nothing else can
   *  start the first of them starts anyway, or waits, as quota.switchLast says), for the way back to a primary (strict: such
   *  an entry always waits, nothing is sent back to a provider at its switch point), or not at all (off: a start by hand, a
   *  relaunch, a restart sheet: the provider is the human's choice) */
  decide<T>(space: string, options: Option<T>[], except?: string, plus: Run[] = [], pass?: Pass, quota: 'new' | 'strict' | 'off' = 'new', level?: PriorityLevel): Choice<T> {
    const held = quota === 'off' || !this.quotaNow ? options : options.map((o) => (o.quota ? o : this.withQuota(o, space)))
    // models.minPriority: the models a task below `level` may not run on (a coordinator or the advisor passes no level)
    const kept = this.settings.minPriority(space)
    return choose<T>({
      space,
      options: held,
      runs: this.runs(except, plus, pass),
      machine: this.settings.maxAtOnce(),
      own: this.settings.maxAtOnce(space),
      unavailable: excludedKey,
      noModels: noModelsKey,
      ...(level !== undefined ? { level, kept: (key: string) => keptFor(kept, key) } : {}),
      ...(quota === 'strict' ? { last: 'wait' as const } : this.quotaLast ? { last: this.quotaLast(space) } : {}),
    })
  }

  /** an option with the quota hold its provider has at a space's threshold, when it has one */
  private withQuota<T>(o: Option<T>, space: string): Option<T> {
    const q = this.quotaNow?.(o.key, space)
    return q ? { ...o, quota: q } : o
  }

  /** whether a model key is blocked (0 allowed) for a space now: nothing starts on it, in any role (choose.ts) */
  blockedKey(space: string, key: string): boolean {
    return blockedOnly(this.decide<null>(space, [{ harness: null, key }]))
  }

  /** the backup a task is on, by its place in its chain: 0 on its primary, else the step of its takeover or its start on a
   *  backup (whichever is the later) */
  stepOf(t: TaskRec) {
    return Math.max(t.tookOver ? (t.tookOver.step ?? 1) : 0, t.onBackup?.step ?? 0)
  }

  /**
   * A task's chain as it may start now: its own agent (task add --agent, else Settings' task agent, or its priority's own
   * chain) first, then its backups in order, as its coordinator's --set keeps them (task.fallback… of the task, else its
   * priority's own backups where that priority has a chain, else its space's, machine's and Everywhere's).
   * After a cut-off that waits for a slot (held.takeover), only the backups past the place it was cut off.
   */
  taskChain(t: TaskRec): { step: number; h: Harness; allow?: true }[] {
    const space = this.nameOf(t) ?? ''
    // one whose agent is there already goes on where it runs (a go, an answer: it resumes, no choice is made), or on the
    // worker you started it on (startNow's switch); a takeover that waits still chooses among its backups below
    const rec = t.worktree && !t.held?.takeover ? this.agents.record(this.key(t)) : undefined
    if (t.switchTo && rec) return [{ step: 0, h: t.switchTo, ...this.allowed(t, t.switchTo) }]
    if (rec) {
      const h = { kind: rec.kind, model: rec.model, effort: rec.effort }
      return [{ step: this.stepOf(t), h, ...this.allowed(t, h) }]
    }
    const level = priorityLevelOf(t.priorityLevel)
    const own = t.agent ?? this.settings.harness('task', space, level)
    const chain: { step: number; h: Harness; allow?: true }[] = [{ step: 0, h: own, ...this.allowed(t, own) }]
    for (const p of this.backupsFor('task', space, t.set, level)) if (p.to) chain.push({ step: p.n, h: backupHarness(p.to, own) })
    const after = t.held?.takeover?.step
    return after === undefined ? chain : chain.filter((x) => x.step > after)
  }

  /** the harness a task starts on now, the first of its chain with room under the caps and not out; or the wait, each
   *  harness and why it cannot (choose.ts). Its own run is not held against it */
  taskChoice(t: TaskRec, plus: Run[] = [], pass?: Pass): Choice<{ step: number; h: Harness }> {
    return this.decide(this.nameOf(t) ?? '', this.chainOptions(this.taskChain(t)), t.id, plus, pass, 'new', priorityLevelOf(t.priorityLevel))
  }

  /** the flag that lets a model the human chose for this task past models.minPriority (keptOk), as a chain item carries it */
  allowed(t: TaskRec, h: Harness): { allow?: true } {
    return t.keptOk?.includes(keyOf(h.kind, h.model)) ? { allow: true } : {}
  }

  /** the priority a task runs at, for the models a rule keeps for one (choose.ts): normal unless raised */
  levelOf(t: TaskRec): PriorityLevel {
    return priorityLevelOf(t.priorityLevel)
  }

  /** a model the human picked for a task below the level its model is kept for (models.minPriority): recorded as keptOk so
   *  the task runs on it, and the words the human is warned with (`Haiku 5.5 is kept for high priority and above`); none when
   *  the model is not kept for this task, or the task is at or above its level */
  keptChosen(t: TaskRec, h: Harness, space = this.nameOf(t) ?? ''): string | undefined {
    const k = this.keptBy(space, h, this.levelOf(t))
    if (!k) return undefined
    this.keepOk(t, [keyOf(h.kind, h.model)])
    return `${k.label} is kept for ${keptLevelWords(k.level)}: this task runs on it anyway, as you chose.`
  }

  /** the models.minPriority entry that keeps a harness from a task at `level` in a space, with the level and the model's words;
   *  none when the harness may run there (or no entry keeps it) */
  keptBy(space: string, h: Harness, level: PriorityLevel): { pattern: string; level: RaisedLevel; label: string } | undefined {
    const keep = keptFor(this.settings.minPriority(space), keyOf(h.kind, h.model))
    if (!keep || mayRun(level, keep)) return undefined
    return { pattern: keep.pattern, level: keep.level, label: chainWords(h) }
  }

  /** the models the human chose for a task although they are kept from its level (keptOk): recorded once, and saved */
  keepOk(t: TaskRec, keys: string[]) {
    t.keptOk = [...new Set([...(t.keptOk ?? []), ...keys])]
    this.save()
  }

  /** the entries a task waits for, by name (a full model or provider, or one that is out): what the summary counts as held
   *  (a blocked one too, when it is all there is) */
  waitingFor(t: TaskRec): string[] {
    const c = this.taskChoice(t)
    return 'wait' in c ? c.wait.map((b) => b.name) : []
  }

  /** a wait in words for a card: `Codex (default) (4 of 4 at once), pi · spark/… (out until 17:00) — every model it may
   *  use is full or out` */
  capWaitLine(wait: Blocked<{ step: number; h: Harness }>[]) {
    return `${this.waitIn(wait)} — every model it may use is ${waitWhy(wait)}`
  }

  /** a chain's wait in words, each harness as its chain names it (chainWords), the spaces as they show */
  private waitIn(wait: Blocked<{ h: Harness }>[]) {
    return waitWords(wait, { words: (x) => chainWords(x.h), shown: (s) => this.places.shownName(s) })
  }

  /** a task's space's own cap on this machine (space.maxTasks), with how many of that space's tasks work now (busy, as
   *  the machine's count is); none when the space has no cap of its own. `space` is the name it was added under (the
   *  key its settings and returns keep); `shown` is the name the human reads (places.shownName) */
  spaceCap(t: TaskRec, pass?: Pass): { space: string; shown: string; max: number; working: number } | undefined {
    const space = this.places.space(t.project)?.name
    const max = space === undefined ? null : this.settings.spaceMax(space)
    if (space === undefined || max === null) return undefined
    return { space, shown: this.places.shownName(space), max, working: this.workingIn(space, pass) }
  }

  /** a task's place in this machine's queue: its space's priority, or none when the space has none (a review line sorts
   *  by this and is short, so it reads the settings per comparison; the tasks' own line sorts with placeOrder) */
  private spaceOrder(space: string) {
    return this.settings.spacePriority(space)
  }

  /** the line review waits are woken in: first in line, then the space's place (space-order.ts), then how long the review
   *  has waited */
  private reviewOrder(a: TaskRec, b: TaskRec) {
    const pa = this.spaceOrder(this.nameOf(a) ?? '')
    const pb = this.spaceOrder(this.nameOf(b) ?? '')
    return Number(firstInLine(b)) - Number(firstInLine(a)) || comparePlace(pa, pb) || (a.reviewWait?.since ?? 0) - (b.reviewWait?.since ?? 0)
  }

  /**
   * The line tasks wait in to start here, computed once: the tasks holding now in the order release() starts them — first
   * in line, then each space's place in the queue, then how long it waited — with the wait each one has of its own and what
   * is truly ahead of each (StartLine). `also`: a task about to hold (one just added, or a go): the line it would join.
   * Every row of one snapshot, the Limits view and release() read it here, so one snapshot sorts the line once.
   */
  startLine(now = Date.now(), also?: TaskRec): StartLine {
    this.lineComputations++
    // the numbers of this machine's spaces read once, never per comparison; the same order the Spaces table and
    // `shepherdr space list` sort by (shared/space-order.ts)
    const byPlace = placeOrder((space) => this.settings.spacePriority(space))
    const space = (t: TaskRec) => this.nameOf(t) ?? ''
    // a task about to hold is as old as the look at it (it holds from now)
    const since = (t: TaskRec) => t.held?.since ?? now
    const pass: Pass = { inSpace: new Map() }
    // a task that is not in the list yet (one being added) joins it for this look
    const tasks = also && !this.tasks.includes(also) ? [...this.tasks, also] : this.tasks
    const order = tasks
      .filter((t) => t === also || (this.holding(t) && !t.archived))
      .sort((a, b) => Number(firstInLine(b)) - Number(firstInLine(a)) || byPlace(space(a), space(b)) || since(a) - since(b))
    const own = new Map(order.map((t) => [t.id, this.ownWait(t, pass)]))
    // the tasks ahead of each that could start, in the order they are ahead: a task held for its own space or model is
    // stepped over, so it neither waits nor is named
    const ahead = new Map<string, { count: number; spaces: string[] }>()
    const spaces: string[] = []
    let count = 0
    for (const t of order) {
      ahead.set(t.id, { count, spaces: [...spaces] })
      if (own.get(t.id)) continue
      count++
      const shown = space(t) ? this.places.shownName(space(t)) : ''
      if (shown && !spaces.includes(shown)) spaces.push(shown)
    }
    return { order, own, ahead }
  }

  /** what is truly ahead of a held task, in words: how many tasks that could start, and their spaces ("4 ahead, of
   *  lyvora-app and lyvora-site"); nothing when it has its turn next */
  private aheadWords(t: TaskRec, line: StartLine) {
    const a = line.ahead.get(t.id)
    if (!a?.count) return ''
    const names = a.spaces.length > 3 ? [...a.spaces.slice(0, 3), `${a.spaces.length - 3} more`] : a.spaces
    return ` · ${a.count} ahead${names.length ? `, of ${andWords(names)}` : ''}`
  }

  /** a held task's line in its row: a task held by its space's cap names the space, as it shows; one held for its models
   *  names each harness of its chain, short (waitShort), and in full when `full` (the row's title) */
  private heldLabel(t: TaskRec, full = false, read?: StartLine) {
    const why = t.held!.why
    if (why === 'model' || why === 'blocked') {
      const c = this.taskChoice(t)
      // every model it may use is blocked: nothing will free up, so the row says so (not a wait)
      if ('wait' in c && blockedOnly(c)) return blockedWords(c.wait).row
      // the row is one short line (waitShort); its title, and the card, name the whole chain (full)
      if ('wait' in c) return `Waiting: ${full ? this.waitIn(c.wait) : waitShort(c.wait, (x) => this.places.shownName(x))}`
    }
    const cap = why === 'space' || why === 'spaceZero' ? this.spaceCap(t) : undefined
    if (cap && why === 'spaceZero') return `${cap.shown} is set to 0 tasks`
    // a wait of its own says its own words, and names nothing ahead: a task of its space or model is stepped over, so what
    // is in the line is not what holds it. Only the shared room and the turn name the tasks ahead
    if (!MACHINE_WIDE.has(why) && why !== 'turn') return cap ? `Waiting for a free slot of ${cap.shown}` : HELD[why]
    // the line this row reads: the one the pass computed, or its own (a row drawn on its own, never a snapshot's)
    const line = read ?? this.startLine()
    return (why === 'turn' && !line.ahead.get(t.id)?.count ? TURN_GAP : HELD[why]) + this.aheadWords(t, line)
  }

  /** the name a space of this machine was added under, for a scope that names it: its place id, the name it was added
   *  under (what the settings and the tasks hold, so checked first), or the name it shows (the CLI's --space takes that) */
  private addedNameOf(name: string) {
    return this.places.space(name)?.name ?? this.places.spaces.find((p) => p.name === name)?.name ?? this.places.byName(name)?.name
  }

  /** how many starts Shepherdr may make by itself now (machine.startEvery): one once the last is that long ago, none
   *  before; with none set, as many as there's room for */
  startsNow(now = Date.now()) {
    const every = this.settings.machine().startEvery
    return !every ? Infinity : now - this.lastStart >= every * 60_000 ? 1 : 0
  }

  /** a start Shepherdr made by itself (the way back's), counted for the next one's wait */
  noteStart(now = Date.now()) {
    this.lastStart = now
  }

  /** how many more tasks may work here now: none while the machine is too loaded */
  freeSlots() {
    const r = this.room()
    if (r.why) return 0
    const l = this.settings.machine()
    return l.max === null ? Infinity : Math.max(0, l.max - this.working())
  }

  /** a held task's line in words, the whole chain named (the Limits page's list of what waits) */
  holdLine(t: TaskRec, line?: StartLine) {
    return this.heldLabel(t, true, line)
  }

  /** whether the task's own machinery, not the human, gives its agent its next word: a review round (running, or
   *  waiting for a reviewer) or its way into main (checks, rebase, gate, merge). Its agent is never parked while it
   *  does (SHE-72): the machinery starts it or sends to it itself, on the same session */
  machineryHoldsAgent(t: TaskRec): boolean {
    return this.reviewLive.has(t.id) || this.reviewing.has(t.id) || (!!t.reviewWait && this.atReviewStep(t)) || !!t.landing
  }

  /** the reviews that wait for a reviewer now: each task, its space and each reviewer that is full or out, in words (none
   *  where none waits) */
  reviewWaits(): { id: string; space: string; words: string }[] {
    return this.tasks
      .filter((t) => !!t.reviewWait && this.atReviewStep(t))
      .sort((a, b) => this.reviewOrder(a, b))
      .flatMap((t) => {
        const c = this.reviewChoice(t)
        return 'wait' in c ? [{ id: t.id, space: this.nameOf(t) ?? '', words: this.waitIn(c.wait) }] : []
      })
  }

  /** tasks held now, in the line release() starts them: first in line, then space priority, then oldest first */
  heldTasks() {
    return this.startLine().order
  }

  /** the space (the name its settings keep, `~` for home) of each task held now, in no order: what the Spaces table counts. The
   *  line's sort and its waits (startLine) are not needed to count them */
  heldSpaces(): string[] {
    return this.tasks.filter((t) => this.holding(t) && !t.archived).map((t) => this.nameOf(t) ?? '~')
  }

  /**
   * The held line in one cheap string, read on each ask for Settings → Models → Limits & usage: each held task's id, why, since,
   * first-in-line and priority level, in the tasks' own order. The view is kept between asks (source.ts limitsNow) and this is what says it
   * is still true: a task held or let go, or a wait of a held task that changed, makes another build; a space's place or
   * another setting drops the kept view itself.
   */
  heldStamp(): string {
    let out = ''
    for (const t of this.tasks) if (t.held && !t.archived) out += `${t.id}:${t.held.why}:${t.held.since}:${firstInLine(t) ? 1 : 0}:${priorityLevelOf(t.priorityLevel)};`
    return out
  }

  /**
   * The whole line of tasks waiting to start on this machine (Settings → Models → Limits & usage' Waiting now), as the engine has it. Held
   * tasks are not here: the view takes those from heldTasks() so the screen cannot disagree with what starts next. Each
   * other task carries its own wait line and, when its wait chain ends at a task you can act on, that task's id and why.
   */
  queueWaiters(now = Date.now()): LimitsQueue {
    const of = (t: TaskRec): QueueTask => {
      const space = this.nameOf(t) ?? '~'
      const level = raisedLevelOf(t.priorityLevel)
      return {
        id: t.id,
        space,
        spaceName: this.places.shownName(space),
        words: '',
        ...(level ? { level } : {}),
        ...(t.scheduled ? { since: t.scheduled.at } : t.landing ? { since: t.landing.at } : {}),
      }
    }
    // walk a queued task's wait chain to the root the human can act on: a task that waits on you, went wrong, was stopped
    // or is gone. A root simply at work needs no mark. `seen` keeps a cycle from looping; `memo` keeps a long chain of
    // hundreds of queued tasks from being walked again for each one behind it, and it keeps both answers: the root found,
    // and none (a chain that ends at a task at work, the common case, which walks once now instead of once per task
    // behind it). A task whose chain ran into a cycle is not kept, and neither is anything above it in that walk: what it
    // reached was cut short, so it says nothing of the same task reached from another (SHE-165).
    const memo = new Map<string, { id: string; words: string } | null>()
    // one walk per chain asked about: how deep it is, and the depth of the task the shallowest cycle it met came back to.
    // A task at or above that depth is the cycle's own way back, so what it reached is all of its answer and is kept; one
    // below it was cut short by the cycle, and what it found says nothing of the same task reached from another chain.
    const rootNeed = (ref: string, seen = new Map<string, number>(), walk = { cycleAt: Infinity, depth: 0 }): { id: string; words: string } | undefined => {
      if (memo.has(ref)) return memo.get(ref) ?? undefined
      const [machine, id] = splitRef(ref)
      if (machine) return undefined
      const above = seen.get(id)
      if (above !== undefined) {
        walk.cycleAt = Math.min(walk.cycleAt, above)
        return undefined
      }
      seen.set(id, walk.depth)
      const depth = walk.depth
      const d = this.task(id)
      const finish = (need?: { id: string; words: string }) => {
        if (walk.cycleAt >= depth) memo.set(ref, need ?? null)
        return need
      }
      // depState treats a task whose space was removed as gone too: its blocker is as little actionable as a deleted one
      if (!d || (!ended(d) && !this.places.space(d.project))) return finish({ id, words: 'is gone' })
      const outcome = this.outcomeOf(d)
      if (outcome === 'failed') return finish({ id, words: 'went wrong' })
      if (outcome === 'stopped') return finish({ id, words: 'was stopped' })
      if (ended(d)) return finish()
      // walk a queued task's own chain first: one halted by a stopped, failed or gone blocker is marked with that root,
      // not with itself. A queued task that only waits on you has no such root, and is marked below.
      if (this.queued(d))
        for (const r of d.after ?? []) {
          walk.depth++
          const need = rootNeed(r, seen, walk)
          walk.depth--
          if (need) return finish(need)
        }
      return this.statusOf(d) === 'need' ? finish({ id, words: 'waits for your reply' }) : finish()
    }
    const queued = this.tasks
      .filter((t) => this.queued(t) && !t.scheduled && !t.archived)
      .map((t) => {
        const q: QueueTask & { blockersWorking?: boolean; first?: boolean } = of(t)
        q.words = this.waitLine(t)
        const need = (t.after ?? []).flatMap((ref) => {
          const n = rootNeed(ref)
          return n ? [n] : []
        })[0]
        if (need) q.need = need
        // a task whose blockers are all at work will go when they finish: it comes before one held up by a need
        const open = this.open(t)
        q.blockersWorking =
          open.length > 0 &&
          open.every((ref) => {
            const d = splitRef(ref)[0] ? undefined : this.task(ref)
            return !!d && this.statusOf(d) === 'work'
          })
        // first in line, as recheck() orders the ones freed at once: among equals, it goes before the others
        if (firstInLine(t)) q.first = true
        return q
      })
      // a stable sort: those whose blockers are all at work first, then a first-in-line task, then the engine's own order
      // (age) inside each group
      .sort((a, b) => Number(!!b.blockersWorking) - Number(!!a.blockersWorking) || Number(!!b.first) - Number(!!a.first))
      .map(({ blockersWorking: _blockersWorking, first: _first, ...q }) => q)
    const scheduled = this.tasks
      .filter((t) => !!t.scheduled && !t.archived && !ended(t))
      .map((t) => {
        const q = of(t)
        q.words = startsLine(t.scheduled!.at, now, this.zone())
        return q
      })
      .sort((a, b) => a.since! - b.since!)
    const todo = this.tasks
      .filter((t) => this.statusOf(t) === 'todo' && !t.archived)
      .map((t) => {
        const q = of(t)
        q.words = `Added ${ago(t.created)}`
        q.since = t.created
        return q
      })
      .sort((a, b) => a.since! - b.since!)
    const merges = this.tasks
      .filter((t) => t.landing?.step === 'queue' && !t.archived && !ended(t))
      .map((t) => {
        const q = of(t)
        q.words = this.landingWords(t, now)
        return q
      })
      .sort((a, b) => a.since! - b.since!)
    return { queued, scheduled, todo, merges }
  }

  /** hold it until there's room: its line says why, and its chat gets a small card. A hold that carries someone's go
   *  text, or one that follows a new task's id being reserved or its brief being edited, is on disk when it returns:
   *  a hard kill in the next second must not lose words that were already reported delivered. */
  private hold(t: TaskRec, why: HeldWhy, go?: { text: string; why: string; plain?: boolean }, durable = false) {
    const l = this.settings.machine()
    t.held = { why, since: t.held?.since ?? Date.now(), ...(go ? { go: go.text, goWhy: go.why, plain: go.plain } : {}) }
    t.after = undefined
    t.todo = undefined
    const id = `held:${t.id}:${Date.now()}`
    const cap = why === 'space' || why === 'spaceZero' ? this.spaceCap(t) : undefined
    const choice = why === 'model' || why === 'blocked' ? this.taskChoice(t) : undefined
    // what is ahead of it in the line now, in the same words as its row (it holds from this moment on)
    const ahead = why === 'slots' || why === 'machine' || why === 'turn' ? this.aheadWords(t, this.startLine()) : ''
    const words = {
      slots: `waiting for a free slot (${this.slotsWords(l.max)})${ahead}`,
      machine: `waiting for the machine: it is busy${ahead}`,
      turn: ahead ? `waiting for its turn${ahead}` : 'waiting for the gap between starts',
      models: 'waiting: every model of this space ran out, so a start would only be cut off too',
      resume: 'waiting: the tasks that were cut off go back to work first',
      space: `waiting for a free slot of ${cap?.shown ?? 'its space'} (${cap?.working ?? 0} of ${cap?.max ?? 0} of its tasks working)`,
      model: choice && 'wait' in choice ? `waiting: ${this.capWaitLine(choice.wait)}` : 'waiting for a free slot of its model',
      blocked:
        choice && 'wait' in choice
          ? `waiting: every model it may use is ${blockedWords(choice.wait).is}: ${blockedWords(choice.wait).fix}`
          : 'waiting: every model it may use is blocked (0 allowed): change its agent or a limit',
      zero: 'waiting: this machine is set to 0 tasks',
      spaceZero: `waiting: ${cap?.shown ?? 'its space'} is set to 0 tasks`,
    }[why]
    this.chats.post(this.key(t), { id, card: { id, task: t.id, status: 'queued', text: words } })
    if (go || durable) this.saveNow()
    else this.saveSoon()
    this.settleOne(t)
    // its turn comes at a pass: one held only by the line asks for it now, so a machine with room does not sit on a task
    // until the next health sample (release() starts the ones ahead of it, and then it, at their turn)
    if (why === 'turn') this.release()
  }

  /**
   * The one rule every start Shepherdr makes by itself passes through: this machine has room for it (room), the spacing
   * after the last start is over (machine.startEvery, none while a task is first in line), and no task ahead of it in the
   * line could start (its turn: the ones waiting for their own space's cap or own model are stepped over). A task marked
   * first in line passes the line and the spacing, as it always did. release() is this same rule walked in the line's
   * order, which is how a turn comes; a task added, a time come, a go and the end of an --after wait ask here.
   */
  private startGate(t: TaskRec, now = Date.now()): { why?: HeldWhy } {
    const r = this.room(t)
    if (r.why) return r
    // a task marked first in line passes both the line and the spacing
    if (!firstInLine(t)) {
      if (!this.startsNow(now)) return { why: 'turn' }
      const line = this.startLine(now, t)
      const at = line.order.indexOf(t)
      if (at > 0 && line.order.slice(0, at).some((h) => !line.own.get(h.id))) return { why: 'turn' }
    }
    // it starts now: this is the last start until machine.startEvery is over, as every start release() makes is
    this.lastStart = now
    return {}
  }

  /** the go, now if this machine has room and its turn came, else once they have */
  private goWhenRoom(t: TaskRec, text: string, why: string, plain = false) {
    const r = this.startGate(t)
    if (r.why) return this.hold(t, r.why, { text, why, plain })
    this.go(t, text, why, plain)
  }

  /**
   * Start held tasks while this machine has room, in the line's order (first in line, then space priority, then age), one
   * at a time machine.startEvery apart (2 min by default): the load averages take minutes to show what a task adds. It is
   * startGate's rule walked in order — a task whose own space or model holds it is stepped over, and a machine without room
   * (or the spacing) stops the walk. Called on each health sample and status change.
   */
  release(now = Date.now()) {
    this.sweepReviews(now)
    // the tasks whose agent is gone with words waiting for it start again where their model has room
    this.wakeWaiting()
    if (this.releasing) return
    this.releasing = true
    try {
      // the line, computed once for this pass
      const line = this.startLine(now)
      const order = line.order
      for (const t of order) {
        const r = this.room(t)
        // its own space waits for its models, or its cap is full, or its model's: another space's or model's may still start
        if (r.why && !MACHINE_WIDE.has(r.why)) {
          if (t.held!.why !== r.why) {
            t.held!.why = r.why
            this.saveSoon()
            this.settleOne(t)
          }
          continue
        }
        if (r.why) {
          // each one waits for the same reason: its line says the one that holds them now
          const stale = order.filter((x) => this.holding(x) && x.held!.why !== r.why)
          for (const x of stale) x.held!.why = r.why
          if (stale.length) this.saveSoon()
          return
        }
        // one first in line doesn't wait for the spacing either
        if (!firstInLine(t) && !this.startsNow(now)) {
          // the room is there and the spacing is all that holds them now: each row says what truly holds it — the wait of
          // its own space or model when it has one (the line's own wait), and the gap otherwise (hold and startGate say
          // the same when a task joins the line). A task ahead of it was started just now, so nothing else is left to say
          let restated = false
          for (const x of order) {
            if (!x.held) continue
            const why = line.own.get(x.id) ?? 'turn'
            if (x.held.why === why) continue
            x.held.why = why
            restated = true
          }
          if (restated) this.saveSoon()
          return
        }
        this.lastStart = now
        const why = {
          slots: 'a slot is free',
          machine: 'the machine has room',
          models: 'its models answer again',
          resume: 'the cut-off tasks went back to work',
          space: 'a slot of its space is free',
          model: 'a slot of its model is free',
          blocked: 'a limit changed',
          zero: 'the machine has room',
          spaceZero: 'its space has room',
          turn: 'its turn came',
        }[t.held!.why]
        // a cut-off that waited for a backup with room takes it over now, as cantGoOn would (the caps are read again there)
        if (t.held!.takeover) {
          const { why: cut, lasting, holdUntil } = t.held!.takeover
          t.held = undefined
          this.saveNow()
          this.cantGoOn(t.id, cut, lasting, false, holdUntil).catch(() => undefined)
          continue
        }
        if (t.held!.go) this.go(t, t.held!.go, `${t.held!.goWhy ?? why} · ${why}`, t.held!.plain)
        else {
          t.held = undefined
          const id = `go:${t.id}:${now}`
          this.chats.post(this.key(t), { id, card: { id, task: t.id, status: 'work', text: `started: ${why}` } })
          this.saveNow()
          this.startTask(t).catch((e) => this.troubled(t, e))
        }
      }
    } finally {
      this.releasing = false
    }
  }

  /* ---------- adding and starting ---------- */

  /**
   * A new task: its agent starts on the brief at once, unless it is added for a time (`at`): that one waits in Scheduled,
   * with no agent yet, and takes its Settings when it starts. The brief ends with the default way of working from
   * Settings; its CLI, model and effort are Settings' too, unless the coordinator chose others for it.
   */
  add(o: {
    project: string
    base?: string
    title: string
    desc?: string
    by: string
    requester?: string
    after?: string[]
    later?: boolean
    at?: number
    agent?: Partial<Harness>
    reviewer?: Partial<Harness>
    /** the task's own extra launch flags, already checked against its CLI; undefined: use its space's Settings row */
    flags?: string[]
    set?: Record<string, string>
    priority?: boolean
    /** its priority level (task add --priority=high), who set it and the reason given, kept in its log and its brief;
     *  none or normal: a normal task */
    level?: { level: PriorityLevel; by: string; why?: string }
    /** a pull request already open that this task takes, resolved and checked before it was added (--pr) */
    pr?: TakenPr
  }) {
    const p = this.places.byName(o.project) ?? this.places.byKey(o.project) ?? this.places.space(o.project)
    if (!p) throw new Error(`No project called ${o.project}`)
    // a new task is in no circle; those already done are not waited for
    const after = this.checkAfter(undefined, o.after ?? []).filter((ref) => this.depState(ref) !== 'done')
    const title = short(o.title)
    const space = placeId.space(p.name)
    this.taskIds.ensure(space, p.key)
    const { id, n, prefix } = this.taskIds.allocate(space)
    p.key = prefix
    this.data.next[prefix] = n
    const work = o.desc ?? (title !== o.title ? o.title : '')
    // the level it is added at (none for normal), with who set it and the reason as one line
    const given = o.level
    const raised = raisedLevelOf(given?.level)
    const level = given && raised ? { level: raised, by: given.by, why: oneLine(given.why) } : undefined
    const raise = level ? priorityFields(level) : {}
    if (o.at !== undefined) {
      // for a time: no agent yet, and no Settings read yet (its brief, its agent and its ways are built when it starts)
      const t: TaskRec = {
        id,
        n,
        project: space,
        base: o.base ?? p.base,
        title,
        desc: work,
        by: o.by,
        requester: o.requester,
        created: Date.now(),
        updated: Date.now(),
        told: 'scheduled',
        ...(o.pr ? { pr: takenPrRecord(o.pr) } : {}),
        ...(after.length ? { after } : {}),
        ...(o.priority ? { priority: true as const } : {}),
        ...raise,
        scheduled: {
          at: o.at,
          desc: work,
          ...(o.set && Object.keys(o.set).length ? { set: o.set } : {}),
          ...(o.later ? { later: true } : {}),
          ...(Object.keys(o.agent ?? {}).length ? { agent: o.agent } : {}),
          ...(o.flags !== undefined ? { flags: o.flags } : {}),
          ...(Object.keys(o.reviewer ?? {}).length ? { reviewer: o.reviewer } : {}),
          ...(raised ? { priorityLevel: raised } : {}),
        },
        ...(Object.keys(o.agent ?? {}).length ? { chosen: true as const } : {}),
        ...(o.flags !== undefined ? { flagsChosen: true as const } : {}),
      }
      this.data.tasks.push(t)
      this.saveNow()
      this.armDue()
      this.emit('news', t.project, `${t.id} was added: ${t.title}`, 'added', { task: t.id, event: 'added' })
      return t
    }
    // its project's defaults: its own, else its machine's, else All machines'
    const reviewer = this.harness(o.reviewer, 'reviewer', p.name, raised)
    const agent = this.harness(o.agent, 'task', p.name, raised)
    if (o.flags !== undefined) agent.flags = o.flags
    const set = o.set && Object.keys(o.set).length ? o.set : undefined
    // each line that differs from Shepherdr's own says who set it: the coordinator's flags, or a level of Settings
    const by = {
      ...this.settings.setBy(p.name, set, raised),
      ...(Object.keys(o.reviewer ?? {}).length ? { reviewer: 'task' as const } : {}),
      ...(Object.keys(o.agent ?? {}).length ? { agent: 'task' as const } : {}),
    }
    const ways = this.settings.ways(p.name, set)
    // the backup reviewer, off unless the human set one (its own keys, or the coordinator's --set for this task)
    const fallback = this.settings.reviewerBackups(p.name, set, raised)
    const how = settingsBlock(id, { ways, reviewer, fallback, agent, by, priority: level })
    const desc = [work, o.later ? LATER : '', how].filter(Boolean).join('\n\n')
    const t: TaskRec = {
      id,
      n,
      project: placeId.space(p.name),
      base: o.base ?? p.base,
      title,
      desc,
      by: o.by,
      requester: o.requester,
      created: Date.now(),
      updated: Date.now(),
      told: after.length ? 'queued' : 'work',
      agent,
      reviewer,
      waitChecks: ways.waitChecks,
      rounds: ways.rounds,
      ...(o.pr ? { pr: takenPrRecord(o.pr) } : {}),
      ...(o.priority ? { priority: true as const } : {}),
      ...raise,
      ...(Object.keys(o.agent ?? {}).length ? { chosen: true as const } : {}),
      ...(o.flags !== undefined ? { flagsChosen: true as const } : {}),
      ...(Object.keys(o.reviewer ?? {}).length ? { reviewerChosen: true as const } : {}),
    }
    if (after.length) t.after = after
    if (set) t.set = set
    // one that starts work now waits for room and its turn in the line (startGate); one for later only reads its brief, so
    // it starts at once. One queued after other tasks gets no worktree, agent or herdr space while it waits: its go starts
    // it (starter), as the scheduler starts a queued task at its turn upstream (3.x herdr-task tick), and a message to it
    // starts it sooner
    const room = after.length || o.later ? {} : this.startGate(t)
    this.data.tasks.push(t)
    if (room.why) {
      t.told = 'queued'
      this.hold(t, room.why, undefined, true) // the id and brief are reserved before the caller is told they were added
    } else this.saveNow()
    this.emit('news', t.project, `${t.id} was added: ${t.title}`, 'added', { task: t.id, event: 'added' })
    if (!room.why && !after.length) this.startTask(t).catch((e) => this.troubled(t, e))
    return t
  }

  /** Settings' CLI, model and effort for tasks (or their reviewer), with what the coordinator chose for this one on
   *  top. Another CLI drops Settings' model, which names one of the first CLI's models; its effort goes in as the
   *  nearest level the other CLI takes (models.ts). `level`: the task's priority, whose chain Settings may name for it
   *  (Settings → Models → Priority); what the coordinator chose still wins over it. */
  private harness(chosen: Partial<Harness> = {}, role: 'task' | 'reviewer' = 'task', project?: string, level?: PriorityLevel): Harness {
    const h = this.settings.harness(role, project, level)
    const changed = !!chosen.kind && chosen.kind !== h.kind
    const out: Harness = { ...h, ...(changed ? { model: undefined } : {}), ...chosen }
    // a switch to another CLI drops Settings' model AND its flags, and takes that CLI's own row instead: a Claude
    // flag must never ride onto a task that now runs Codex, even if a restart is still far away (SHEP-266)
    if (changed) {
      delete out.flags
      const other = this.settings.flags(chosen.kind!, project)
      if (other.length) out.flags = other
    }
    return out
  }

  /* ---------- scheduled: a task that starts by itself at a time (--at / --in) ---------- */

  /** the time zone every time here is read in: Settings' (time.zone, Everywhere), as the heartbeat and automations' */
  private zone() {
    return this.settings.zone()
  }

  /**
   * A task added for a time takes its Settings when it starts, not when it was added: its brief's Settings block, its
   * agent and reviewer, and the ways it works are built here, from Settings as they are now. A task scheduled after it
   * was added already has its brief; it is left as it is.
   */
  private materialize(t: TaskRec) {
    const s = t.scheduled
    if (!s || s.desc === undefined) return
    const p = this.proj(t)
    // its priority, as it was when it was added or last changed while it waited: its agent and its reviewer are those of
    // that priority's chain (or Normal's, where the priority sets none), unless task add chose them
    const raised = raisedLevelOf(s.priorityLevel)
    if (raised) t.priorityLevel = raised
    else delete t.priorityLevel
    const reviewer = this.harness(s.reviewer, 'reviewer', p.name, raised)
    const agent = this.harness(s.agent, 'task', p.name, raised)
    if (s.flags !== undefined) agent.flags = s.flags
    const set = s.set && Object.keys(s.set).length ? s.set : undefined
    const by = {
      ...this.settings.setBy(p.name, set, raised),
      ...(Object.keys(s.reviewer ?? {}).length ? { reviewer: 'task' as const } : {}),
      ...(Object.keys(s.agent ?? {}).length ? { agent: 'task' as const } : {}),
    }
    const ways = this.settings.ways(p.name, set)
    const last = t.priorityLog?.at(-1)
    const priority = raised ? { level: raised, by: last?.to === raised ? last.by : undefined, why: last?.to === raised ? last.why : undefined } : undefined
    t.desc = [s.desc, s.later ? LATER : '', settingsBlock(t.id, { ways, reviewer, fallback: this.settings.reviewerBackups(p.name, set, raised), agent, by, priority })].filter(Boolean).join('\n\n')
    t.agent = agent
    t.chosen = Object.keys(s.agent ?? {}).length ? true : undefined
    t.flagsChosen = s.flags !== undefined ? true : undefined
    t.reviewer = reviewer
    t.reviewerChosen = Object.keys(s.reviewer ?? {}).length ? true : undefined
    t.waitChecks = ways.waitChecks
    t.rounds = ways.rounds
    if (set) t.set = set
  }

  /**
   * The timer for the next task due: at its exact time, and never longer than a minute at a stretch, so a clock that
   * moved or a machine that slept still starts it on the next look.
   */
  private armDue() {
    clearTimeout(this.dueTimer)
    const next = this.dueTasks()
      .map((t) => t.scheduled!.at)
      .sort((a, b) => a - b)[0]
    if (next === undefined) return
    const wait = Math.max(250, next - Date.now())
    const x = setTimeout(
      () => {
        this.duePass()
        this.armDue()
      },
      Math.min(wait, 60_000),
    )
    x.unref?.()
    this.dueTimer = x
  }

  /** tasks waiting for a time, whose agent starts then: not stopped, not archived, not done */
  private dueTasks() {
    return this.tasks.filter((t) => !!t.scheduled && !ended(t) && !t.stopped && !t.archived)
  }

  /** the tasks whose time has come now, oldest time first */
  dueNow(now = Date.now()) {
    return this.dueTasks()
      .filter((t) => t.scheduled!.at <= now)
      .sort((a, b) => a.scheduled!.at - b.scheduled!.at)
  }

  /** Start every task whose time has come (on the timer, and on the first look after a start): also one whose time
   *  passed while Shepherdr was off, which starts as soon as it is back and says so in its chat. */
  duePass(now = Date.now(), note?: string) {
    for (const t of this.dueNow(now)) this.beginScheduled(t, now, note)
  }

  /**
   * Its time has come: it starts as a task added now would. It takes its Settings first (a setting changed since it was
   * added counts), then waits for room on this machine, and for the tasks it was queued after (--after) — an agent of
   * its own starts only once both hold, with no countdown left to show.
   */
  private beginScheduled(t: TaskRec, now = Date.now(), note?: string) {
    const s = t.scheduled!
    const late = now - s.at > MISSED_BY
    try {
      this.materialize(t)
    } catch (e) {
      t.scheduled = undefined
      this.troubled(t, e)
      return
    }
    t.scheduled = undefined
    if (late) {
      const id = `due:${t.id}:${now}`
      const when = clockWords(s.at, now, this.zone())
      // why it is late: Shepherdr was off at its time (the usual case), or it was put away and brought back
      const why = note ?? 'while Shepherdr was off'
      this.chats.post(this.key(t), { id, card: { id, task: t.id, status: 'queued', text: `its time (${when}) passed ${why}: starting now` } })
    }
    // what it waits for still open: it is queued now, and Shepherdr starts it once those are done. One that is done
    // already is no wait any more: kept, it would start the agent on the queued line all the same
    const open = this.queued(t) ? this.open(t) : []
    t.after = open.length ? open : undefined
    if (open.length) {
      t.told = 'queued'
      this.save()
      this.settleOne(t)
      return
    }
    const r = this.startGate(t, now)
    if (r.why) {
      this.hold(t, r.why)
      return
    }
    if (!late) {
      const id = `due:${t.id}:${now}`
      this.chats.post(this.key(t), { id, card: { id, task: t.id, status: 'work', text: 'its time came: starting' } })
    }
    this.saveNow()
    this.startTask(t).catch((e) => this.troubled(t, e))
  }

  /**
   * Start a task that has not started yet by itself at a time (`task queue <id> --at …`), or (null) cancel its time and
   * start it now, waiting for room and for what it waits for like a task added now. A task already at work, or one
   * whose agent ran before, keeps its own life: only one that has not started can be scheduled.
   */
  schedule(id: string, at: number | null): { at?: number; queued?: string[]; held?: HeldWhy } {
    const t = this.req(id)
    if (ended(t)) throw new Error(`${t.id} is Done already (${t.closed ? 'nothing to merge' : 'merged'})`)
    if (t.worktree || this.starting.has(t.id) || this.agents.record(this.key(t)))
      throw new Error(`${t.id} has already started: only a task that has not started yet can wait for a time. Write to its chat, or stop it first (shepherdr task stop ${t.id}).`)
    t.stopped = undefined
    t.todo = undefined
    t.trouble = undefined
    if (at !== null) {
      // it keeps what it waits for (--after): at its time it waits for the machine, and for those, before its agent starts
      t.held = undefined
      // a task added for a time keeps the brief it was added with, unread by Settings; one scheduled after it was added
      // already has its own, whole
      t.scheduled = { ...(t.scheduled ?? {}), at }
      this.saveNow()
      this.armDue()
      this.settle(t)
      return { at }
    }
    // cancelled: from now on it waits for nothing but room, and for what it waits for (those done already are no wait)
    this.materialize(t)
    t.scheduled = undefined
    this.saveNow()
    this.armDue()
    const open = this.queued(t) ? this.open(t) : []
    t.after = open.length ? open : undefined
    if (open.length) {
      this.settle(t)
      return { queued: open }
    }
    const r = this.startGate(t)
    if (r.why) {
      this.hold(t, r.why)
      return { held: r.why }
    }
    // no longer held: it starts here, and release() must not start it a second time
    t.held = undefined
    this.startTask(t).catch((e) => this.troubled(t, e))
    return {}
  }

  /** its agent waits for a go: To do until something is written to it (the go, or a change to the brief) */
  todo(id: string) {
    const t = this.req(id)
    if (ended(t)) throw new Error(`${t.id} is Done already (${t.closed ? 'nothing to merge' : 'merged'})`)
    t.todo = true
    // waiting for a go of its own: no longer just paused
    t.paused = undefined
    clearTimeout(this.later.get(t.id))
    this.settle(t)
    return t
  }

  private env(key: string) {
    return {
      ...(has('browser') ? browserEnv(key.split('/')[0]) : {}),
      ...agentEnv(key, ROOT),
    }
  }

  private async startTask(t: TaskRec) {
    this.starting.add(t.id)
    t.trouble = undefined
    this.emit('changed')
    try {
      // a server that may start no agent makes nothing for one either: no worktree, no branch, nothing in herdr
      if (!launchesAgents()) throw refusedLaunch(this.key(t))
      // the harness it starts on: its own, when it has room under the caps and is not out, else the first backup of its
      // chain that has (choose.ts). Every one full or out: it is held for a slot, and nothing is made
      const c = this.taskChoice(t)
      if ('wait' in c) {
        this.hold(t, blockedOnly(c) ? 'blocked' : 'model')
        return
      }
      const { step, h } = c.harness
      // its run counts on the model chosen from now on, before its agent shows it there (runs)
      this.claim(this.key(t), { key: keyOf(h.kind, h.model), space: this.nameOf(t) ?? '', role: 'task', id: t.id })
      const p = this.proj(t)
      const branch = branchFor(t)
      // Old records without a snapshot keep the existing fallback; new tasks snapshot at add.
      t.base ??= p.base
      this.saveNow()
      await G.validateBase(p.path, t.base)
      // herdr dropping a call is tried again, as its agent's start does (agents.ts launch): creating the worktree finds the one a
      // dropped try made, instead of making another
      // a taken pull request's worktree starts at its head, still on the task's own branch
      const from = await this.prStart(t, p)
      const made = await retrying(() => this.wt.create({ repo: p.path, name: p.name }, branch, t.base!, labelOf(t), undefined, from), startDelays(), dropped).catch((e) => {
        throw new Error(`Could not make a worktree: ${(e as Error).message}`)
      })
      Object.assign(t, { branch, worktree: made.path })
      this.saveNow()
      // on a backup because its primary was full or out: a card in its chat says so, and the agent is told it too
      if (step > 0) {
        t.onBackup = { step, kind: h.kind, at: Date.now() }
        const card = `cap:${t.id}:${Date.now()}`
        const why = c.skipped[0]
        const text = `Started on ${harnessWords(fitHarness(h))}${why ? `: ${capWords(why, (x) => this.places.shownName(x))}` : ''}`
        this.chats.post(this.key(t), { id: card, card: { id: card, task: t.id, status: 'work', text } })
      } else delete t.onBackup
      const first = this.queued(t) ? `${taskFirst(t)}\n\n${queuedLine(this.open(t), 'start', t.id)}` : taskFirst(t)
      await this.launch(t, step > 0 ? `${first}\n\n${capLine(harnessWords(fitHarness(h)))}` : first, made, step > 0 ? h : undefined)
      this.briefing.add(t.id)
      clearTimeout(this.later.get(`${t.id}:brief`))
      const x = setTimeout(() => {
        this.later.delete(`${t.id}:brief`)
        if (this.briefing.delete(t.id)) this.settle(t)
      }, BRIEF_WAIT)
      x.unref?.()
      this.later.set(`${t.id}:brief`, x)
    } catch (e) {
      // went wrong before its worktree was there: it shows so
      t.trouble = troubleOf(e)
      throw e
    } finally {
      this.starting.delete(t.id)
      this.unclaim(this.key(t))
      this.begun(t)
      this.settle(t)
    }
  }

  /**
   * Its agent, in its herdr space. A worktree that is gone (a stop with no work put it away) is made again first, in
   * the same folder, so its agent's session (kept by folder) is found again; never a finished task's.
   */
  private async launch(t: TaskRec, first?: string, made?: Made, as?: Harness, restart?: Restart) {
    // refused before the worktree it would make, the herdr space it would open and the CLI trust file it would write
    if (!launchesAgents()) throw refusedLaunch(this.key(t))
    const key = this.key(t)
    // a new run (a start, a restart, an agent that is gone started again) on a model that is full or blocked is refused
    // before anything is made: an agent that runs is only found again, and adds no run
    const hold = this.launchHold(t, as)
    if (hold) throw new Error(this.capRefusal('Not started', hold))
    // and one that goes ahead counts on its model from this moment, before anything awaits: starts begun in the same
    // tick (several messages to several parked agents) each see the runs the others just took, and never pass the cap
    // together. A start of a task's own or a restart has claimed already (startTask, restart)
    const claimed = !this.claims.has(key) && (as !== undefined || this.agents.status(key) === 'gone')
    if (claimed) this.claim(key, { key: this.launchKey(t, as), space: this.nameOf(t) ?? '', role: 'task', id: t.id })
    try {
      return await this.launchAgent(t, first, made, as, restart)
    } finally {
      if (claimed) this.unclaim(key)
    }
  }

  private async launchAgent(t: TaskRec, first?: string, made?: Made, as?: Harness, restart?: Restart) {
    const key = this.key(t)
    const rec = this.agents.record(key)
    const p = this.proj(t)
    const home = { repo: p.path, name: p.name }
    if (!made && !ended(t) && !existsSync(t.worktree!) && this.agents.status(key) === 'gone') {
      const from = await this.prStart(t, p)
      made = await this.wt.create(home, t.branch!, t.base!, labelOf(t), t.worktree, from)
      t.worktree = made.path
      this.saveNow()
    }
    // back to work in the worktree it had (not one made just now): what came into its base meanwhile reaches it first
    const moved = made ? undefined : await this.freshen(t).catch(() => undefined)
    if (moved) {
      if (restart) {
        const before = restart
        restart = async () => [await before(), moved].filter(Boolean).join('\n\n')
      } else first = first ? `${first}\n\n${moved}` : moved
    }
    const set = this.settings.harness('task', this.nameOf(t), priorityLevelOf(t.priorityLevel))
    // The harness this launch really uses, in one place: a restart or a backup's own choice, else what its record already
    // runs (a relaunch after a stop or a recovery), else the task's own --agent/--model/--effort, else Settings. Settings
    // only ever goes in `set` (the restart hint); it can never write kind/model/effort on a relaunch or a recovery, so
    // the record always shows the CLI and model that really run in the pane.
    const own = as ?? (rec ? { kind: rec.kind, model: rec.model, effort: rec.effort, flags: rec.flags } : (t.agent ?? set))
    const env = { ...this.env(key), ...accountEnv(own.kind) }
    // extra flags belong to one CLI. A restart is authoritative: a restart from cleared Settings has no flags, so it
    // clears the old ones; a restart on the same CLI keeps the task's own --flags when the sheet brought none. Without
    // a restart, the record's flags survive a relaunch, a resume and a crash's recovery. A switch to another CLI has no
    // flags of its own here. cleanFlags drops what no longer validates.
    const asked = as === undefined ? undefined : (as.flags ?? (as.kind === t.agent?.kind && t.flagsChosen ? t.agent.flags : undefined) ?? (set.kind === as.kind ? set.flags : undefined) ?? [])
    const flags = cleanFlags(
      own.kind,
      asked ?? (rec && rec.kind === own.kind ? rec.flags : undefined) ?? (t.agent && t.agent.kind === own.kind ? t.agent.flags : undefined) ?? (set.kind === own.kind ? set.flags : undefined) ?? [],
    ).keep
    // say so when a switch left the old CLI's flags behind: without this they would just disappear, and the person
    // could go on believing they still applied (SHEP-266)
    if (rec && rec.kind !== own.kind && rec.flags?.length)
      console.info(
        `shepherdr: ${t.id} switched its agent from ${rec.kind} to ${own.kind}: its extra flags (${flagWords(rec.flags)}) were for ${rec.kind} and were dropped. Set flags for ${own.kind} in Settings or on the task.`,
      )
    trustWorktree(t.worktree!, own.kind, env)
    // which instruction files its agent reads (tasks.contextFiles, or its model's entry in tasks.contextFilesByModel): kept to
    // its worktree's own (and, with worktree, its CLI's user-level ones), the digest of the host's rules goes into its
    // instructions in place of the folders above it (context-files.ts). The model is the one this launch starts on, so a
    // restart or a backup on another model reads that model's entries. Only where something was taken out: Claude Code and
    // pi. Codex and Antigravity never read above the repository (Antigravity has its own global rules), and OpenCode still
    // reads every folder up to the home folder, so the digest would only repeat what it already has.
    const modelKey = keyOf(own.kind, own.model)
    const contextFiles = this.settings.contextFiles(this.nameOf(t), modelKey)
    const rules = contextFiles !== 'all' && (isClaude(own.kind) || own.kind === 'pi') ? hostRulesPrompt(hostRulesText(this.settings.hostRules(this.nameOf(t), modelKey))) : ''
    const spec: Spec = {
      access: 'full',
      key,
      name: rec?.name ?? `shep-${t.id.toLowerCase()}`,
      kind: own.kind,
      flags,
      // a restart to 'default' clears a model the record kept; otherwise what it ran is what it runs again
      ...(as ? { model: as.model ?? 'default', effort: as.effort } : { model: own.model, effort: own.effort }),
      // what Settings said when it started on them: a change since is offered as a restart (restart.ts)
      ...(as || !rec ? { set } : {}),
      cwd: t.worktree!,
      workspace: labelOf(t),
      tab: 'Agent',
      system:
        taskPrompt({ id: t.id, branch: t.branch!, base: t.base!, pr: t.pr }, pastTimes(this.data.tasks, t)) +
        '\n\n' +
        privatePrompt(this.settings.instructions('task', this.nameOf(t)), this.settings.instructions('reviewer', this.nameOf(t))) +
        (rules ? `\n\n${rules}` : ''),
      contextFiles,
      env,
      first,
      pane: this.paneOf(t, made, env),
    }
    return restart ? this.agents.restart(spec, restart) : this.agents.ensure(spec)
  }

  /** where its agent's run goes: a tab of its own in its worktree's herdr space, made or opened again (worktrees.ts) */
  private paneOf(t: TaskRec, made?: Made, env = this.env(this.key(t))) {
    return () => this.wt.agentPane({ home: this.homeOf(t), wt: t.worktree!, label: labelOf(t), tab: 'Agent', env, made })
  }

  /**
   * You start a task that waits (queued, held, To do, scheduled) now: it no longer waits for the tasks it was queued
   * after nor for a time, and it is first in line, past the machine's load, pressure and spacing; never past its slots,
   * where it waits for the next free one ahead of the others. `on`: a worker of your choosing for this task's agent
   * alone (its reviewer and its backups stay as Settings say). Returns what still holds it.
   */
  async startNow(id: string, on?: Harness): Promise<{ held?: HeldWhy }> {
    const t = this.req(id)
    if (ended(t)) throw new Error(`${t.id} is Done already (${t.closed ? 'nothing to merge' : 'merged'})`)
    if (this.starting.has(t.id) || this.handing.has(t.id) || ['work', 'merging', 'need', 'ready'].includes(this.statusOf(t)))
      throw new Error(`${t.id} isn't waiting to start${on ? ': Restart agent… changes what it runs on' : ''}`)
    if (t.scheduled) {
      this.materialize(t)
      t.scheduled = undefined
      this.armDue()
    }
    const was = this.queued(t) ? t.after! : []
    if (on) t.agent = on
    Object.assign(t, { priority: true as const, after: undefined, todo: undefined, stopped: undefined, paused: undefined, held: undefined })
    const rec = this.agents.record(this.key(t))
    // its agent's record is on another worker, waiting in its worktree or gone from it (its worktree too, put away by a
    // stop: the restart makes it again, as launch does): the go restarts it on yours, or its
    // start would resume the record's (taskChain) and wait for that one's room. Start now with no worker keeps the one
    // Start with… picked before: its turn comes now, on it
    if (on) t.switchTo = t.worktree && rec && !sameHarness({ kind: rec.kind, model: rec.model, effort: rec.effort }, on) ? on : undefined
    const why = `you started it now${on ? ` on ${harnessWords(fitHarness(on))}` : ''}${was.length ? `; it no longer waits for ${was.join(', ')}` : ''}`
    const goText = was.length ? goLine(was, [], true) : 'Go: you were started now, start the work.'
    const r = this.startGate(t)
    if (r.why) {
      if (t.worktree) this.hold(t, r.why, { text: goText, why })
      else this.hold(t, r.why)
      return { held: r.why }
    }
    if (t.worktree) this.go(t, goText, why)
    else {
      const card = `go:${t.id}:${Date.now()}`
      this.chats.post(this.key(t), { id: card, card: { id: card, task: t.id, status: 'work', text: `started: ${why}` } })
      this.saveNow()
      // as a task added with room starts: one that can't start says so on the task
      this.startTask(t).catch((e) => this.troubled(t, e))
    }
    return {}
  }

  /** Start with…: the worker a task that waits starts on, for it alone (its own agent, never Settings'), and nothing
   *  else: it stays in line as it is. One whose agent waits in its worktree on another is restarted on it at its go */
  setWorker(id: string, on: Harness) {
    const t = this.req(id)
    if (ended(t) || !['queued', 'todo', 'scheduled'].includes(this.statusOf(t))) throw new Error(`${t.id} isn't waiting to start: Restart agent… changes what it runs on`)
    t.agent = on
    // a worker picked here is no task add's flag any more
    t.chosen = undefined
    if (t.scheduled) t.scheduled.agent = on
    const rec = this.agents.record(this.key(t))
    // as startNow: its agent's record on another worker, there or gone, is restarted on this one at its go
    t.switchTo = t.worktree && rec && !sameHarness({ kind: rec.kind, model: rec.model, effort: rec.effort }, on) ? on : undefined
    const id2 = `worker:${t.id}:${Date.now()}`
    this.chats.post(this.key(t), { id: id2, card: { id: id2, task: t.id, text: `Starts on ${harnessWords(fitHarness(on))} when its turn comes` } })
    this.saveNow()
    this.settleOne(t)
    return t
  }

  /**
   * Settings' task agent changed (task.agent, task.model or task.effort): the waiting tasks it reaches take what
   * Settings now name for their space, each as Start with… sets it (setWorker), so they run on it at their turn.
   * Scope: `space` (that space's waiting tasks, whatever its own setting), or `key` at the Everywhere or machine level
   * (every space of this machine that does not set that key itself: one that does keeps its own). Running tasks keep
   * their agent, and so does one already on it. `dry`: count only, change nothing. `level`: the priority whose own keys
   * changed (task.high.model…): only the tasks of that priority are reached, each on what Settings now name for it (the
   * priority's chain, or Normal's where it sets none); without it the keys are Normal's, and reach the tasks whose
   * agent reads Normal's chain, never one on a priority's chain of its own.
   */
  retuneWaiting(scope: { space: string } | { key: string }, dry = false, level?: RaisedLevel): Retune {
    const out: Retune = { changed: 0, same: 0, follow: 0, pinned: 0, running: 0, started: 0, kept: [], spaces: [] }
    const want = 'space' in scope ? this.addedNameOf(scope.space) : undefined
    const plan: { t: TaskRec; on: Harness }[] = []
    const perSpace = new Map<string, { on: Harness; changed: number }>()
    for (const t of this.tasks) {
      const space = this.nameOf(t)
      if (t.archived || ended(t) || !space || ('space' in scope && space !== want) || !this.reachedBy(t, 'task', level)) continue
      const taskLevel = priorityLevelOf(t.priorityLevel)
      const waiting = WAITING.includes(this.statusOf(t))
      if (!('space' in scope) && this.settings.pick(scope.key, { space }).from === 'space') {
        if (waiting && !out.kept.includes(space)) out.kept.push(space)
        continue
      }
      if (!waiting) {
        out.running++
        continue
      }
      // a scheduled task takes Settings when it starts, over the flags task add gave it (if any): with none, it follows
      // Settings already; so does one the way back starts again on what Settings name
      const flags = t.scheduled?.agent
      const cur = t.scheduled ? (flags && Object.keys(flags).length ? this.harness(flags, 'task', space, taskLevel) : undefined) : t.agent
      if (!cur || this.goesBack?.(t)) {
        out.follow++
        continue
      }
      const on = this.settings.harness('task', space, taskLevel)
      if (sameHarness(cur, on)) {
        out.same++
        continue
      }
      out.changed++
      if (t.chosen) out.pinned++
      const s = perSpace.get(space) ?? { on, changed: 0 }
      s.changed++
      perSpace.set(space, s)
      plan.push({ t, on })
    }
    if (!dry) for (const { t, on } of plan) this.setWorker(t.id, on)
    // the answer names each space as it shows; the scope and the settings keep the name it was added under
    out.kept = out.kept.map((name) => this.places.shownName(name))
    out.spaces = [...perSpace].map(([name, s]) => ({ name: this.places.shownName(name), ...s }))
    return out
  }

  /**
   * Settings' task backups changed (task.fallback…, backup.model, backup.effort, task.fallback<n>…): a waiting task reads
   * Settings' backups when it starts or falls back, so only one with backups of its own (task add --set, or a scheduled
   * one's) takes what Settings name now: its own backup keys go, and it follows Settings like the rest. Waiting tasks with
   * none are `follow`, and a task already on the same backups is `same`. Running tasks keep what they run on. Scope as
   * retuneWaiting: a space's own, or Everywhere's and this machine's with a space that sets the key keeping its own. `dry`:
   * count only. `level`: as retuneWaiting: a priority's own backup keys reach only the tasks of that priority.
   */
  retuneBackups(scope: { space: string } | { key: string }, dry = false, level?: RaisedLevel): Retune {
    const out: Retune = { changed: 0, same: 0, follow: 0, pinned: 0, running: 0, started: 0, kept: [], spaces: [] }
    const want = 'space' in scope ? this.addedNameOf(scope.space) : undefined
    const plan: TaskRec[] = []
    const perSpace = new Map<string, { on: Harness; changed: number }>()
    for (const t of this.tasks) {
      const space = this.nameOf(t)
      if (t.archived || ended(t) || !space || ('space' in scope && space !== want) || !this.reachedBy(t, 'task', level)) continue
      const waiting = WAITING.includes(this.statusOf(t))
      if (!('space' in scope) && this.settings.pick(scope.key, { space }).from === 'space') {
        if (waiting && !out.kept.includes(space)) out.kept.push(space)
        continue
      }
      if (!waiting) {
        out.running++
        continue
      }
      const own = ownBackups(t)
      if (!Object.keys(own).length) {
        out.follow++
        continue
      }
      if (!Object.entries(own).some(([k, v]) => this.settings.get(k, space) !== v)) {
        out.same++
        continue
      }
      out.changed++
      out.pinned++
      // the first backup a waiting task falls back on, or its primary when it has none: the words name a space's place
      const taskLevel = priorityLevelOf(t.priorityLevel)
      const primary = this.settings.harness('task', space, taskLevel)
      const first = this.backupsFor('task', space, undefined, taskLevel)[0]?.to
      const on = first ? backupHarness(first, primary) : primary
      const s = perSpace.get(space) ?? { on, changed: 0 }
      s.changed++
      perSpace.set(space, s)
      plan.push(t)
    }
    if (!dry)
      for (const t of plan) {
        dropOwnBackups(t)
        const id = `backups:${t.id}:${Date.now()}`
        this.chats.post(this.key(t), { id, card: { id, task: t.id, text: 'Backups take what Settings name now (its own from task add are dropped)' } })
        this.saveNow()
        this.settleOne(t)
      }
    out.kept = out.kept.map((name) => this.places.shownName(name))
    out.spaces = [...perSpace].map(([name, s]) => ({ name: this.places.shownName(name), ...s }))
    return out
  }

  /**
   * Settings' reviewer changed (reviewer.agent, reviewer.model, reviewer.effort, and the backup reviewers' keys): every task
   * it reaches that is not done takes what Settings now name for its space, as a task added now would — the waiting ones
   * and the started ones alike (working, asking, ready, merging: the operator's rule, 2026-11-14). Their brief's Settings
   * block says it: its Reviewer line is written again (rebriefReviewer), the words above it untouched. Scope as
   * retuneWaiting: a space's own setting for the key it changes is kept. A waiting task whose agent has its brief already
   * cannot read a changed block, so its agent hears the new Reviewer line with its go (takeNote), and nothing is sent now.
   * A started one is sent nothing either: its next round (shepherdr review) names the reviewer it runs with, and a round
   * already counted ends on the one it had. A scheduled task builds its brief at its time, so it follows Settings unless
   * task add gave it a reviewer of its own (that goes). A reviewer task add chose (reviewerChosen) is changed too, and
   * counted apart. Done and archived tasks keep theirs. `dry`: count only. `level`: as retuneWaiting: a priority's own
   * reviewer keys reach only the tasks of that priority; Normal's reach those whose reviewer reads Normal's chain.
   */
  retuneReviewers(scope: { space: string } | { key: string }, dry = false, level?: RaisedLevel): Retune {
    const out: Retune = { changed: 0, same: 0, follow: 0, pinned: 0, running: 0, started: 0, kept: [], spaces: [] }
    const want = 'space' in scope ? this.addedNameOf(scope.space) : undefined
    const plan: (() => void)[] = []
    const perSpace = new Map<string, { on: Harness; changed: number }>()
    const told = (t: TaskRec, on: Harness, waiting: boolean) => {
      const words = `Reviewed by ${harnessWords(fitHarness(on))}`
      const id = `reviewer:${t.id}:${Date.now()}`
      const text = !waiting ? `${words} from its next review round` : this.hasBrief(t) ? `${words}: its agent is told at its go` : `${words} when its turn comes`
      this.chats.post(this.key(t), { id, card: { id, task: t.id, text } })
    }
    for (const t of this.tasks) {
      const space = this.nameOf(t)
      if (t.archived || ended(t) || !space || ('space' in scope && space !== want) || !this.reachedBy(t, 'reviewer', level)) continue
      const waiting = WAITING.includes(this.statusOf(t))
      if (!('space' in scope) && this.settings.pick(scope.key, { space }).from === 'space') {
        if (!out.kept.includes(space)) out.kept.push(space)
        continue
      }
      const taskLevel = priorityLevelOf(t.priorityLevel)
      const on = this.settings.harness('reviewer', space, taskLevel)
      let pinned: boolean
      let changed: () => void
      if (t.scheduled) {
        // its brief is built at its time from Settings: only a reviewer task add gave it is a change
        const flags = t.scheduled.reviewer
        if (!flags || !Object.keys(flags).length) {
          out.follow++
          continue
        }
        if (sameHarness(this.harness(flags, 'reviewer', space, taskLevel), on)) {
          out.same++
          continue
        }
        pinned = true
        changed = () => {
          t.scheduled!.reviewer = undefined
          told(t, on, true)
        }
      } else {
        const fallback = this.settings.reviewerBackups(space, t.set, taskLevel)
        const review = this.settings.ways(space, t.set).review
        const desc = rebriefReviewer(t.desc, { id: t.id, reviewer: on, fallback, review, by: this.settings.setBy(space, t.set, taskLevel).reviewer })
        if ((!t.reviewer || sameHarness(t.reviewer, on)) && desc === t.desc && !t.reviewerChosen) {
          out.same++
          continue
        }
        pinned = !!t.reviewerChosen
        changed = () => {
          const line = reviewerLine(on, (briefReview(desc) ?? review) ? fallback : undefined, t.id)
          t.reviewer = on
          t.desc = desc
          t.reviewerChosen = undefined
          // a waiting agent with its brief hears it at its go; a started one, from its next round's answer
          if (waiting && this.hasBrief(t)) t.reviewerNote = reviewerChangedLine(line)
          told(t, on, waiting)
        }
      }
      if (waiting) out.changed++
      else out.started++
      if (pinned) out.pinned++
      const s = perSpace.get(space) ?? { on, changed: 0 }
      s.changed++
      perSpace.set(space, s)
      plan.push(changed)
    }
    if (!dry && plan.length) {
      for (const f of plan) f()
      this.saveNow()
    }
    // as retuneWaiting: the answer names each space as it shows
    out.kept = out.kept.map((name) => this.places.shownName(name))
    out.spaces = [...perSpace].map(([name, s]) => ({ name: this.places.shownName(name), ...s }))
    return out
  }

  /** a coordinator's mark (task priority, task add --priority): first in line, past the machine's load, pressure and
   *  spacing, within its slots; off: back in line by its age. Nothing more: what it is queued after still holds it */
  setPriority(id: string, on: boolean) {
    const t = this.req(id)
    if (ended(t)) throw new Error(`${t.id} is Done already (${t.closed ? 'nothing to merge' : 'merged'})`)
    t.priority = on ? true : undefined
    this.saveNow()
    this.settleOne(t)
    this.release()
    return t
  }

  /**
   * Change a task's priority level (shepherdr task priority <id> high, the screen's Priority…): the record, the one
   * place a scheduled task reads it again from, and the log (who, from, to and the reason). The same level again changes
   * nothing and logs nothing. Critical is first in line as well, so the line is looked at again, as setPriority does. What
   * the task runs on follows its priority (resolveLevel): one that has not started takes its new priority's agent and
   * reviewer; a started one reviews its next round on the new reviewer, and its agent moves to the new priority's primary
   * at a safe point when this was a raise to a priority with a chain of its own (levelMovePlan marks it). `normal` is never
   * written: it takes the key away.
   */
  setPriorityLevel(id: string, level: PriorityLevel, o: { by: string; why?: string }): { task: TaskRec; from: PriorityLevel; to: PriorityLevel; changed: boolean; runs: LevelRuns } {
    const t = this.req(id)
    if (ended(t)) throw new Error(`${t.id} is Done already (${t.closed ? 'nothing to merge' : 'merged'})`)
    const from = priorityLevelOf(t.priorityLevel)
    if (from === level) return { task: t, from, to: level, changed: false, runs: this.resolveLevel(t, level, false) }
    const raised = raisedLevelOf(level)
    if (raised) t.priorityLevel = raised
    else delete t.priorityLevel
    if (t.scheduled) {
      if (raised) t.scheduled.priorityLevel = raised
      else delete t.scheduled.priorityLevel
    }
    const why = oneLine(o.why)
    t.priorityLog = [...(t.priorityLog ?? []), { at: Date.now(), by: o.by, from, to: level, ...(why ? { why } : {}) }].slice(-PRIORITY_LOG_MAX)
    // a move the priority before this one had pending is over, whatever this change is: a raise marks its own below
    delete t.levelMove
    const runs = this.resolveLevel(t, level, true)
    if (!runs.waiting && t.worktree) Object.assign(runs, this.markMove(t, from, level, { by: o.by, why }))
    this.saveNow()
    this.settleOne(t)
    this.release()
    return { task: t, from, to: level, changed: true, runs }
  }

  /** where a task's agent runs now: what its record says it runs, else its own agent (one that has not been started has none) */
  private runningOn(t: TaskRec): Harness | undefined {
    const rec = this.agents.record(this.key(t))
    return rec ? { kind: rec.kind, model: rec.model, effort: rec.effort } : t.agent
  }

  /** a priority's primary as the restart takes it: its model and effort said, `default` where the CLI's own is meant, so
   *  that nothing of Settings' Normal chain (the restart reads the role's own keys for what a restart leaves out) can fill
   *  in a model or an effort the priority left at default */
  private explicit(h: Harness): Harness {
    return { ...h, model: h.model ?? 'default', effort: h.effort ?? 'default' }
  }

  /**
   * What a change of priority does to the agent of a task that has started, as the command says it: a raise to a priority
   * that has a chain of its own moves it onto that chain's primary, unless its agent is its own choice (task add) or already
   * runs there; a lowering, or a priority that follows Normal, moves nothing. Nothing is changed here (markMove marks it).
   */
  private levelMovePlan(t: TaskRec, from: PriorityLevel, to: PriorityLevel): Pick<LevelRuns, 'move' | 'stays'> {
    const raised = raisedLevelOf(to)
    if (!raised || PRIORITY_LEVELS.indexOf(to) <= PRIORITY_LEVELS.indexOf(from)) return { stays: 'lowered' }
    if (t.chosen) return { stays: 'chosen' }
    const space = this.nameOf(t)
    if (!this.settings.levelOwns('task', raised, space)) return { stays: 'follows' }
    const target = this.explicit(this.settings.harness('task', space, raised))
    const on = this.runningOn(t)
    if (on && sameHarness(on, target)) return { stays: 'there' }
    return { move: { to: target, cross: !!on && on.kind !== target.kind } }
  }

  /** the plan above, and the marker a move needs to be applied later (levelMove) */
  private markMove(t: TaskRec, from: PriorityLevel, to: PriorityLevel, o: { by: string; why?: string }): Pick<LevelRuns, 'move' | 'stays'> {
    const plan = this.levelMovePlan(t, from, to)
    const raised = raisedLevelOf(to)
    if (plan.move && raised) t.levelMove = { level: raised, at: Date.now(), by: o.by, ...(o.why ? { why: o.why } : {}) }
    return plan
  }

  /** where a raise of this task to `level` would move its agent now: its priority's primary, said; none when it would move
   *  nothing (it has not started, its agent is its own choice, a lowering, no chain, or it runs there already). The
   *  command asks before it changes anything, so a `--now` the target cannot take changes nothing */
  movesOnRaise(t: TaskRec, level: PriorityLevel): Harness | undefined {
    if (!t.worktree || ended(t) || WAITING.includes(this.statusOf(t))) return undefined
    return this.levelMovePlan(t, priorityLevelOf(t.priorityLevel), level).move?.to
  }

  /**
   * Where a task's pending move (levelMove) goes now: its priority's primary as Settings name it at this moment, so a change
   * of Settings since the raise counts, with its model and effort said (explicit). None where the move no longer holds: its
   * priority changed or sets no chain any more, its agent is its own choice, it is done or archived, or it runs there
   * already. `drop`: the marker of such a move is taken off (the watcher does; a view never changes a task)
   */
  levelMoveTarget(t: TaskRec, drop = false): Harness | undefined {
    const m = t.levelMove
    if (!m) return undefined
    const space = this.nameOf(t)
    const level = raisedLevelOf(t.priorityLevel)
    const live = level === m.level && !t.chosen && !ended(t) && !t.archived && this.settings.levelOwns('task', level, space)
    const target = live ? this.explicit(this.settings.harness('task', space, level)) : undefined
    const on = this.runningOn(t)
    if (target && !(on && sameHarness(on, target))) return target
    if (drop) {
      delete t.levelMove
      this.saveSoon()
    }
    return undefined
  }

  /** the view's word for a pending move: what it waits for, in a few words (source.ts levelMoveWords), as a key of its own */
  private moveView(t: TaskRec): { priorityMove?: string } {
    const words = this.levelMoveWords?.(t)
    return words ? { priorityMove: words } : {}
  }

  /**
   * The priority whose own chain a task's agent (role task) or its reviewer reads at its space: its priority where that
   * priority sets a chain for the role (Settings → Models → Priority), else normal, whose chain is Settings' own. A
   * priority that sets none follows Normal, so such a task is a normal one wherever a chain is read.
   */
  chainLevel(t: TaskRec, role: LevelRole): PriorityLevel {
    const level = priorityLevelOf(t.priorityLevel)
    return this.settings.levelOwns(role, level, this.nameOf(t)) ? level : 'normal'
  }

  /** whether the keys of a priority (task.high.model…) or, with none, Normal's keys are the ones a task's agent or reviewer
   *  reads: the tasks of that priority, or those whose chain for the role is Normal's (retuneWaiting and its kin) */
  private reachedBy(t: TaskRec, role: LevelRole, level?: RaisedLevel): boolean {
    return level ? priorityLevelOf(t.priorityLevel) === level : this.chainLevel(t, role) === 'normal'
  }

  /**
   * What a task runs on once its priority is `to`, and (`apply`) the change made for it. A task that has not started (held,
   * queued behind --after, scheduled, To do) resolves its agent and its reviewer again unless task add chose them, as
   * retuneWaiting and retuneReviewers do for a Settings change, and the Agent, Reviewer and Priority lines of its brief say the
   * new truth; one for a time that has no brief yet builds it all from its priority when it starts (materialize). A started
   * task keeps its agent (a restart moves it) and its brief's Priority line follows, with its reviewer, which is the new
   * priority's from its next review round (retuneReviewers).
   */
  private resolveLevel(t: TaskRec, to: PriorityLevel, apply: boolean): LevelRuns {
    const space = this.nameOf(t)
    const s = t.scheduled
    // a task added for a time reads all of it again when it starts: nothing is kept for it to change now
    if (s && s.desc !== undefined) {
      const own = Object.keys(s.agent ?? {}).length > 0
      return {
        waiting: true,
        unbuilt: true,
        agentChosen: own,
        agent: space ? this.harness(s.agent, 'task', space, to) : undefined,
        reviewer: space ? this.harness(s.reviewer, 'reviewer', space, to) : undefined,
      }
    }
    const waiting = WAITING.includes(this.statusOf(t))
    const runs: LevelRuns = { waiting, unbuilt: false, agentChosen: !!t.chosen, agent: t.agent, reviewer: t.reviewer }
    if (!space) return runs
    // its agent: a waiting one's is its new priority's, as Start with… sets a worker (a card says it); a started one stays
    if (waiting && !t.chosen && !this.goesBack?.(t)) {
      const on = this.settings.harness('task', space, to)
      runs.agent = on
      if (apply && (!t.agent || !sameHarness(t.agent, on))) this.setWorker(t.id, on)
    }
    // its reviewer: the new priority's unless task add chose it, with the backups of its new priority either way
    const on = t.reviewerChosen && t.reviewer ? t.reviewer : this.settings.harness('reviewer', space, to)
    const fallback = this.settings.reviewerBackups(space, t.set, to)
    const review = this.settings.ways(space, t.set).review
    const by = this.settings.setBy(space, t.set, to)
    const last = t.priorityLog?.at(-1)
    const raisedTo = raisedLevelOf(to)
    const priority = raisedTo ? { level: raisedTo, by: last?.to === to ? last.by : undefined, why: last?.to === to ? last.why : undefined } : null
    runs.reviewer = on
    if (!apply) return runs
    const desc = rebriefBlock(t.desc, {
      id: t.id,
      reviewer: { h: on, fallback, review, by: t.reviewerChosen ? 'task' : by.reviewer },
      // a started agent stays on what it runs on: its line says so by being left as it is
      ...(waiting && runs.agent ? { agent: { h: runs.agent, by: t.chosen ? ('task' as const) : by.agent } } : {}),
      // the brief a started agent has read keeps the priority it was written with, as it always has: the log and task show say the rest
      ...(waiting ? { priority } : {}),
    })
    const changed = !t.reviewer || !sameHarness(t.reviewer, on)
    t.reviewer = on
    const said = desc !== t.desc
    t.desc = desc
    // a waiting agent that has its brief already hears it at its go, once; a started one reads its next round's answer
    if (waiting && this.hasBrief(t) && said) {
      const line = reviewerLine(on, (briefReview(desc) ?? review) ? fallback : undefined, t.id)
      t.reviewerNote = [changed ? reviewerChangedLine(line) : '', priorityChangedLine(priority?.level)].filter(Boolean).join('\n\n')
    }
    if (changed) {
      const id = `reviewer:${t.id}:${Date.now()}`
      const words = `Reviewed by ${harnessWords(fitHarness(on))}`
      const text = !waiting ? `${words} from its next review round` : this.hasBrief(t) ? `${words}: its agent is told at its go` : `${words} when its turn comes`
      this.chats.post(this.key(t), { id, card: { id, task: t.id, text } })
    }
    return runs
  }

  /**
   * Bring a task's branch up to its base before its agent goes back to work in the worktree it had: what was merged into
   * the base meanwhile (build settings, the check, its tools, AGENTS.md) reaches it at once instead of at its merge. Only
   * a clean worktree is rebased, and a conflict leaves it as it was (G.rebase aborts). Its chat gets a card, and what
   * comes back is its agent's note (hidden from the chat): rebased, or what to do at its next good point. Nothing when
   * its base didn't move, or for a task done or on its way into its base. The local base is what merges here keep up to
   * date: no fetch, so a way back of many tasks asks the remote nothing.
   */
  private async freshen(t: TaskRec): Promise<string | undefined> {
    if (ended(t) || t.landing || !t.base || !t.worktree || !existsSync(t.worktree)) return
    // a taken pull request's commits are already on GitHub: rebasing them here would make the next non-forced push to
    // its branch fail. Base changes reach the task at merge time, where they are merged in rather than rebased.
    if (t.pr?.taken) return
    const wt = t.worktree
    const base = t.base
    if (!(await G.git(wt, 'rev-parse', '--verify', '--quiet', `refs/heads/${base}`)).ok) return
    if ((await G.git(wt, 'merge-base', '--is-ancestor', base, 'HEAD')).ok) return
    const from = (await G.git(wt, 'merge-base', base, 'HEAD')).out
    if (!from) return
    const commits = (await G.git(wt, 'log', '--format=%h %s', `${from}..${base}`)).out.split('\n').filter(Boolean)
    const rules = (await G.git(wt, 'diff', '--name-only', `${from}..${base}`, '--', ':(glob)**/AGENTS.md', ':(glob)**/CLAUDE.md')).out.split('\n').filter(Boolean)
    const state: BaseMoved['state'] = (await G.dirty(wt)) ? 'dirty' : (await G.rebase(wt, base)).ok ? 'rebased' : 'conflict'
    const m: BaseMoved = { base, commits, rules, state, ...(this.gateOf(t) ? { gate: true } : {}) }
    const key = this.key(t)
    const id = `base:${t.id}:${Date.now()}`
    this.chats.post(key, { id, card: { id, task: t.id, text: baseMovedCard(m) } })
    return hidden(baseMovedLine(m), 'base')
  }

  /**
   * Words about to go in to a task's agent that waits at rest, its turn over: it asked you something on a card, ended
   * its turn without reporting done, is To do, or reported ready. They take it back to work, so its branch is brought up
   * to its base first (freshen), and they carry the note. Nothing for an agent mid-turn (a permission, its CLI's own
   * question: the answer goes in as keys while its turn goes on), at work, or gone (its start does this), nor for a task
   * done or queued (the way back starts that one).
   */
  async beforeWords(id: string): Promise<string | undefined> {
    const t = this.task(id)
    if (!t || ended(t)) return
    if (['working', 'blocked', 'gone'].includes(this.agents.status(this.key(t)))) return
    if (!['need', 'todo', 'ready'].includes(this.statusOf(t))) return
    return this.freshen(t).catch(() => undefined)
  }

  /** what keeps a task's agent from a new run now (caps: full or blocked), its own run aside: on `as` when given (a
   *  restart, a backup), else on what it runs (its record), else on what it starts on. None while its agent runs (it is
   *  only found again) */
  launchHold(t: TaskRec, as?: Harness): Blocked<null>[] | undefined {
    if (!as && this.agents.status(this.key(t)) !== 'gone') return undefined
    return this.capHold(this.nameOf(t) ?? '', this.launchKey(t, as), t.id)
  }

  /** the model a new run of a task's agent goes on, as its usage is kept (keyOf): `as` when given (a restart, a backup),
   *  else what its record runs, else what it starts on */
  private launchKey(t: TaskRec, as?: Harness) {
    const rec = this.agents.record(this.key(t))
    const on = as ?? (rec ? { kind: rec.kind, model: rec.model } : (t.agent ?? this.settings.harness('task', this.nameOf(t), priorityLevelOf(t.priorityLevel))))
    return keyOf(on.kind, on.model)
  }

  /**
   * Writing to a task whose agent stopped starts it again, with its memory. `fresh`: its session is gone (start.ts), so
   * it starts on a new one and is told its brief again: all it remembers of the work is the branch and the chat. Its
   * model full or blocked: it is not started now and the start is no failed one (the send behind it says so, and a task
   * whose model is full waits for room, startRefused; wakeWaiting starts it once there is, with what was written to it).
   * One start at a time for a task: a call while it starts is the same start.
   */
  resume(id: string, fresh = false) {
    const t = this.task(id)
    if (!t?.worktree) return Promise.resolve(null)
    const on = this.waking.get(id)
    if (on?.fresh === fresh) return on.p
    const hold = this.launchHold(t)
    if (hold) return Promise.reject(new Error(this.capRefusal('Not started', hold)))
    const first = fresh ? `${taskFirst(t)}\n\n${freshLine()}` : undefined
    const p: Promise<unknown> = this.launch(t, first)
      .catch((e) => {
        // it never got going: the human hears why, in the chat and on the task, and nothing starts it again meanwhile
        const kind = this.agents.record(this.key(t))?.kind
        this.startFailed(this.key(t), `${kind ? (CLI_NAME[kind] ?? kind) : 'Its agent'} couldn't start: ${troubleOf(e)}`)
        return null
      })
      .finally(() => {
        if (this.waking.get(id)?.p === p) this.waking.delete(id)
      })
    this.waking.set(id, { fresh, p })
    return p
  }

  /** words wait for its agent, which Shepherdr closed (parked by the idle sweep, or stopped), and nothing is starting it:
   *  the task waits to start again. It is no run of its model's and no slot of its space's meanwhile; a start takes its run
   *  in the same breath (launch claims it), so nothing is both. One whose agent stopped by itself is the revive loop's */
  private waitsToWake(t: TaskRec) {
    const key = this.key(t)
    return (
      !!this.agents.record(key)?.finished &&
      this.agents.status(key) === 'gone' &&
      this.agents.waiting(key).length > 0 &&
      !this.claims.has(key) &&
      !this.waking.has(t.id) &&
      !this.starting.has(t.id) &&
      !this.handing.has(t.id)
    )
  }

  /** it is Queued for this alone, not for the tasks it waits for, a held start or the way back */
  private wakeWait(t: TaskRec) {
    return this.waitsToWake(t) && !this.queued(t) && !this.holding(t) && !this.goesBack?.(t)
  }

  /**
   * The start behind a message to a task's agent was refused or failed (agents.ts, whatever sent it: a coordinator's tell,
   * your message, news). Its model is full: the task waits for room (Queued), its words stay in the outbox, and
   * wakeWaiting starts it in turn once there is. Any other reason — its model is blocked (0 allowed), the launch threw —
   * is said in its chat and shown on the task, as a start that went wrong is (startFailed), and nothing starts it again
   * until someone writes to it.
   */
  startRefused(key: string, e: unknown) {
    const t = this.task(key.split('/')[0])
    if (!t || key !== this.key(t) || ended(t) || t.archived) return
    const hold = this.launchHold(t)
    if (hold && !allBlocked(hold)) return this.waitForRoom(t, hold)
    const kind = this.agents.record(key)?.kind
    this.startFailed(key, `${kind ? (CLI_NAME[kind] ?? kind) : 'Its agent'} couldn't start: ${troubleOf(e)}`)
  }

  /** a task waits for room on its model from now on (roomWaits): one card in its chat and one line in the log, however
   *  often it is refused again; its row says what it waits for */
  private waitForRoom(t: TaskRec, hold: Blocked<null>[]) {
    const was = this.roomWaits.get(t.id)
    this.roomWaits.set(t.id, { since: was?.since ?? Date.now(), hold })
    if (!was) {
      const why = this.capHoldWords(hold)
      const id = `room:${t.id}:${Date.now()}`
      this.chats.post(this.key(t), {
        id,
        card: { id, task: t.id, status: 'queued', text: `Waiting for a free slot of its model: ${why}. It starts again once there is room, and what was written to it goes in then.` },
      })
      console.info(`shepherdr: ${t.id}'s agent waits for room on its model: ${why}`)
    }
    this.settleOne(t)
  }

  /**
   * The tasks whose agent Shepherdr closed (parked by the idle sweep, or stopped) and that have words waiting for it start
   * again, the one that waited longest first: the words ask for it, and they go in once it is up, in order, on its session.
   * A task whose model has no room waits for it, Queued, and starts once it does; each start counts on its model at once
   * (launch claims it), so several waiting for the same model take it one by one as runs end and never pass its cap. A
   * start refused for any other reason is said (startRefused). Called with every release (each status change and health
   * sample), and when Shepherdr starts, so nothing waits on a start that was refused once. An agent that stopped by itself
   * is the revive loop's (source.ts).
   */
  wakeWaiting() {
    // herdr out of reach says nothing of which agents are gone
    if (this.agents.reachable === false || !launchesAgents()) return
    // a wait that is over: its agent started, or what waited for it is gone
    for (const id of [...this.roomWaits.keys()]) {
      const t = this.task(id)
      if (t && this.waitsToWake(t)) continue
      this.roomWaits.delete(id)
      if (t) this.settleOne(t)
    }
    const waiting = this.tasks.filter((t) => this.wakes(t)).sort((a, b) => this.waitedSince(a) - this.waitedSince(b))
    for (const t of waiting) this.wake(t)
  }

  /** it waits to start again, and may: not one that ended, was archived, was put away, or whose last start went wrong
   *  (that is the human's to try again, by writing: start.ts); never one Needs you, To do or in another queue's hands */
  private wakes(t: TaskRec) {
    if (ended(t) || t.archived || !t.worktree || this.cleaning.has(t.id) || this.startFailedAt(this.key(t)) !== undefined) return false
    return this.wakeWait(t) && this.statusOf(t) === 'queued'
  }

  /** since when words wait for a task's agent */
  private waitedSince(t: TaskRec) {
    return this.roomWaits.get(t.id)?.since ?? this.agents.waiting(this.key(t))[0]?.at ?? 0
  }

  /** one waiting task's turn: its model is full, it waits on; blocked (0 allowed, set while it waited), it is said as a start
   *  that went wrong and is no longer woken; else it starts again, and what waits for it goes in */
  private wake(t: TaskRec) {
    const key = this.key(t)
    const hold = this.launchHold(t)
    if (hold && !allBlocked(hold)) return this.waitForRoom(t, hold)
    this.roomWaits.delete(t.id)
    if (hold) return this.startRefused(key, new Error(this.capRefusal('Not started', hold)))
    // resume is refused only by a cap hold, which the two returns above have ruled out (a launch that throws is its own
    // startFailed). The handler stays all the same: nothing in the server catches a rejection that gets away, and one
    // would end it
    void this.resume(t.id).then(
      () => {
        if (this.agents.status(key) !== 'gone') void this.agents.deliver(key)
      },
      // coverage-exempt: resume rejects only for a cap hold, and the blocked and the full cases returned above, with nothing awaited between
      (e) => this.startRefused(key, e),
    )
  }

  /**
   * A start that never became a turn (start.ts): its chat says the error with the reason, a task shows it instead of
   * working, and nothing starts it again until someone writes to it, or a fresh session was the way on.
   */
  startFailed(key: string, why: string, at = Date.now()) {
    const before = this.failedStarts.get(key)
    // one launch, one error: a look that comes again, or the relaunch loop, says nothing new
    if (before !== undefined && at <= before.at) return
    this.failedStarts.set(key, { at, why })
    const card = `start-failed:${key}:${at}`
    this.chats.post(key, { id: card, card: { id: card, text: why } })
    const t = this.task(key.split('/')[0])
    if (!t || key !== this.key(t) || ended(t) || t.archived) return
    t.trouble = why
    t.startTrouble = why
    this.settle(t)
  }

  /** when this chat's last start failed, if it did: the relaunch loop leaves a failed start to the human */
  startFailedAt(key: string) {
    return this.failedStarts.get(key)
  }

  /** it began its turn, or something was handed to it: its start is no longer a failed one, and the error it shows for
   *  it goes (one that was another trouble, or that a restart kept, stays) */
  private started(key: string) {
    this.failedStarts.delete(key)
    const t = this.task(key.split('/')[0])
    if (!t || key !== this.key(t) || !t.startTrouble) return
    // another trouble replaced the start's own: that one is not this
    if (t.trouble === t.startTrouble) t.trouble = undefined
    t.startTrouble = undefined
    this.settle(t)
  }

  /**
   * Its agent started again on this CLI, model and effort (the restart sheet, shepherdr restart). Mid-turn it is
   * interrupted first. The same CLI resumes its session; another takes over with the brief, the branch's commits,
   * what lies uncommitted and the chat's last messages. What you sent meanwhile waits for it; its worktree and branch
   * stay as they are; a card in its chat marks it. back: Shepherdr starts it again once the primary answers again
   * (return.ts) — back from its backup, or again on the model that cut it off: it is told so, and its backup may go in
   * again the next time that one runs out. moved: Shepherdr moves it because its priority was raised onto that priority's
   * own models (source.ts moveByPriority, `task priority --now`): it is told so, and the chain it is on is that
   * priority's, so a backup of that chain is the one a later cut-off takes. A start that went wrong before is over once it
   * starts.
   */
  async restart(id: string, to: Harness, back?: BackWhy, moved?: PriorityMove) {
    const t = this.req(id)
    if (ended(t)) throw new Error(`${t.id} is Done already (${t.closed ? 'nothing to merge' : 'merged'}): it has no agent to restart.`)
    if (!t.worktree) throw new Error(`${t.id} hasn't started yet: it starts on what its brief says.`)
    if (this.handing.has(t.id)) throw new Error(`${t.id}'s agent is starting again already.`)
    if (!this.installed(to.kind)) throw new Error(`${CLI_NAME[to.kind] ?? to.kind} isn't installed on this machine.`)
    const key = this.key(t)
    const h = fitHarness(to)
    // a model full or blocked under the caps is refused before anything stops (its own run is not counted against it)
    const hold = this.launchHold(t, h)
    if (hold) throw new Error(this.capRefusal('Not restarted', hold))
    const from = this.agents.record(key)?.kind ?? t.agent?.kind ?? ''
    const name = (k: string) => CLI_NAME[k] ?? k
    const words = harnessWords(h)
    this.handing.add(t.id)
    this.claim(key, { key: keyOf(h.kind, h.model), space: this.nameOf(t) ?? '', role: 'task', id: t.id })
    // a restart that goes ahead takes it out of the hold it waited in (the machine's room, a model's slot): the agent it
    // starts is a run of its own, counted where it runs, not a task still in line; and what its hold kept to say to it (its
    // coordinator's go) goes to that agent with its first message, once, as the go itself would have
    const held = t.held
    t.held = undefined
    try {
      // what it is told, read once its turn has stopped: what it did meanwhile counts
      const first = async () => {
        await this.agents.stopTurn(key)
        // a reviewer Settings changed meanwhile: the same CLI, which reads its brief from its session, is told it now;
        // another CLI reads the brief as it is now (taskFirst), which has it
        const reviewer = this.takeNote(t)
        const said = held?.go ? (held.plain ? held.go : hidden(held.go, 'go')) : undefined
        if (from === h.kind) return [hidden([resumedLine(words, back, moved), reviewer].filter(Boolean).join('\n\n'), 'restart'), said].filter(Boolean).join('\n\n')
        return [hidden(`${taskFirst(t)}\n\n${restartLine({ from: name(from), to: words, back: !!back, ...(moved ? { moved } : {}), ...(await this.soFar(t, key, name(from))) })}`, 'restart'), said]
          .filter(Boolean)
          .join('\n\n')
      }
      await this.launch(t, undefined, undefined, { ...h, model: h.model ?? '', effort: h.effort ?? '' }, first)
      // a pause or a stop is over: it carries on; and it is no start on a backup by the caps any more
      t.onBackup = undefined
      t.stopped = undefined
      t.paused = undefined
      t.agent = h
      // it started: what went wrong with a start before is over
      t.trouble = undefined
      // back on its primary: the backup's one go is given back, for the next time that one runs out. Moved onto its priority's
      // chain it is on that chain's primary, with all of the chain's backups to come, whichever backup of the other it was on
      if (back || moved) t.tookOver = undefined
      // what its priority's move waited for is over once it runs there, or once the human, or its priority's move itself, put
      // it somewhere: only the way back (a backup, a cap) leaves a pending move to go on waiting
      const target = this.levelMoveTarget(t)
      if (t.levelMove && (moved || !back || !target || sameHarness(h, target))) delete t.levelMove
      const card = `restart:${t.id}:${Date.now()}`
      this.chats.post(key, { id: card, card: { id: card, restart: true, text: moved ? movedCardWords(words, moved) : back ? wentBackCardWords(words, back) : `Restarted on ${words}` } })
      // the words its hold kept reached it: a small card says why it started, as the go's does
      if (held?.go) {
        const id = `go:${t.id}:${Date.now()}`
        this.chats.post(key, { id, card: { id, task: t.id, status: 'work', text: `started: ${held.goWhy ?? 'its hold ended'} · restarted` } })
      }
    } catch (e) {
      // nothing started: it waits as it did, with what it was to be told
      if (held && !t.held) t.held = held
      throw e
    } finally {
      this.handing.delete(t.id)
      this.unclaim(key)
      this.saveNow()
      this.settle(t)
    }
    return words
  }

  /** a task switched model live: a backup takeover wait from the old model is over */
  switched(id: string) {
    const t = this.task(id)
    if (!t?.held?.takeover) return
    t.held = undefined
    this.saveNow()
    this.settle(t)
  }

  /** its agent works and its brief has gone in: it is at work on it, no longer To do */
  private begun(t: TaskRec) {
    const key = this.key(t)
    if (!this.briefing.has(t.id) || this.agents.status(key) !== 'working' || this.agents.waiting(key).length) return
    this.briefing.delete(t.id)
    clearTimeout(this.later.get(`${t.id}:brief`))
    this.later.delete(`${t.id}:brief`)
  }

  /** something went in to an agent: its brief, maybe, which it may already be at work on */
  sent(key: string) {
    const t = this.task(key.split('/')[0])
    if (!t || !this.briefing.has(t.id)) return
    this.begun(t)
    this.settle(t)
  }

  /**
   * After a start: a takeover a restart of Shepherdr cut short (its handover still kept: the backup never came up) is taken
   * again, from where it stood before it (its takeover before), with the same reason, so the next backup of its chain with
   * room goes in as it would have. Never one of a task that is done, archived or stopped since.
   */
  resumeTakeovers() {
    for (const t of this.tasks.filter((x) => x.handover)) {
      const h = t.handover!
      t.handover = undefined
      t.tookOver = h.prior
      this.saveNow()
      if (ended(t) || t.archived || t.stopped) continue
      void this.cantGoOn(t.id, h.why, h.lasting, false, h.holdUntil).catch(() => undefined)
    }
  }

  /**
   * The backups a task's agent may go to now: what this task keeps for itself (task add --set) first, then its space's
   * settings, its machine's and Everywhere's, the ones after the one it is on now (all of them, while none took over), and
   * the harness its agent runs on, its own (task add --agent) where it has one, else what Settings name
   */
  private backupsLeft(t: TaskRec) {
    const space = this.nameOf(t)
    // its priority level's chain (Settings → Models by priority): the backups of the level it runs at
    const level = priorityLevelOf(t.priorityLevel)
    const at = this.stepOf(t)
    const later = this.backupsFor('task', space, t.set, level).filter((p) => p.n > at)
    const own = t.agent ?? this.settings.harness('task', space, level)
    // each backup goes in once: past the last one, a takeover that keeps failing is the human's, not a loop
    return { space, at, later, own, candidates: later.filter((p) => p.to) }
  }

  /**
   * Whether a backup can take this task's agent over now, or once a slot of its model is free: what retry.ts asks before it
   * waits out an error that passes by itself only once (then the second cut hands over) instead of four times. Not when it
   * has no backup left, or when every one is blocked, out or held out for a while (cantGoOn's own choice, choose.ts)
   */
  canHandOver(id: string): boolean {
    const t = this.task(id)
    if (!t?.worktree || !this.mayRetry(this.key(t))) return false
    const { space, own, candidates } = this.backupsLeft(t)
    const options = candidates.flatMap((p) => (p.to ? [{ plan: p, h: backupHarness(p.to, own) }] : []))
    return options.length > 0 && canTakeOver(this.decide(space ?? '', this.chainOptions(options), t.id, [], undefined, 'new', this.levelOf(t)))
  }

  /**
   * Its agent can't go on (retry.ts): out of allowance, signed out, or its provider still down after the last try, or a
   * model that keeps cutting it off (an error that passes by itself, twice within half an hour). The next backup of its
   * chain (Settings' task.fallback on backup.model and backup.effort, then the 2nd to the 10th, of its space) takes over,
   * each once: the same CLI starts again and resumes its own session, so nothing is lost; another CLI takes over in the
   * same worktree and branch, with the brief and what was done so far. Once the last one can't go on either, or none is
   * set, it waits for you. `holdUntil`: it was an error that passes by itself, so once the backup is up the model it left
   * is held out of every new start and way back until then (return.ts Returns.hold).
   */
  async cantGoOn(id: string, why: string, lasting = false, blocked = false, holdUntil?: number) {
    const t = this.task(id)
    if (!t || !this.mayRetry(this.key(t)) || this.handing.has(t.id)) return
    const key = this.key(t)
    const rec = this.agents.record(key)
    const from = rec?.kind ?? t.agent?.kind ?? ''
    const { space, at, later, own, candidates } = this.backupsLeft(t)
    // the harness its agent really ran on: its own (task add --agent) where it has one, else what Settings name
    const ran: Harness = rec ? { kind: rec.kind, model: rec.model, effort: rec.effort } : own
    // waits for the human from here: one cut off for good is started again once its provider answers (return.ts). A
    // note that can't be written never changes what happens to the task
    const stuck = () => {
      if (!lasting) return
      try {
        this.noteStuck?.(t, ran, why.charAt(0).toLowerCase() + why.slice(1))
      } catch (e) {
        console.error(`shepherdr: couldn't keep that ${t.id} waits for its provider: ${(e as Error).message}`)
      }
    }
    if (!t.worktree) return this.settle(t)
    if (!candidates.length) {
      stuck()
      return this.noBackup(key, later.find((p) => p.why)?.why)
    }
    // the first backup with room under the caps and not out (choose.ts); every one full or out: the task waits for a slot,
    // and release() takes the backup over once one is free (held.takeover)
    const c = this.decide(space ?? '', this.chainOptions(candidates.map((p) => ({ plan: p, h: backupHarness(p.to!, own) }))), t.id, [], undefined, 'new', this.levelOf(t))
    if ('wait' in c) {
      // every backup blocked (0 allowed): it never starts until a limit changes; otherwise it waits for a slot
      this.hold(t, blockedOnly(c) ? 'blocked' : 'model')
      t.held!.takeover = { why: why.charAt(0).toLowerCase() + why.slice(1), step: at, lasting, ...(holdUntil ? { holdUntil } : {}) }
      this.saveNow()
      stuck()
      return this.settle(t)
    }
    const plan = c.harness.plan
    const to = plan.to!.kind
    // only an agent whose session is there has one to keep: one with no record, or whose session is gone, starts fresh,
    // with the brief and the chat
    const same = to === from && !!rec && !rec.fresh && (!!rec.sessionId || rec.logs.length > 0)
    const name = (k: string) => CLI_NAME[k] ?? k
    // what it takes over from, and how to be where it ran: a space herdr closes under the backup is opened again there
    const prior = t.tookOver
    const home = this.homeOf(t)
    // its agent's record as the hand-over found it: a start writes its own CLI (and a session it never ran) over it
    // before it asks herdr for a pane, and a retry or a later start must begin from what the agent really was
    const rec0 = rec ? { ...rec } : undefined
    this.handing.add(t.id)
    // on its way from here: a restart before the backup is up takes it again (resumeTakeovers)
    t.handover = { why, lasting, ...(holdUntil ? { holdUntil } : {}), ...(prior ? { prior } : {}), at: Date.now() }
    // kept on the mark: the way back adopts an open takeover as an outage, but a one-response filter refusal is none
    t.tookOver = { from, to, why: why.charAt(0).toLowerCase() + why.slice(1), at: Date.now(), step: plan.n, ...(blocked ? { blocked: true } : {}) }
    this.saveNow()
    // Settings' Backup model and effort (this task's own first), or else the task's own: its CLI may not take them, in
    // which case it starts on its own default. Its run counts there from now on: another cut-off a moment later sees it
    const h: Harness = backupHarness(plan.to!, own)
    this.claim(key, { key: keyOf(h.kind, h.model), space: space ?? '', role: 'task', id: t.id })
    this.settle(t)
    try {
      const words = harnessWords(fitHarness(h))
      const first = same
        ? hidden(backupKeptLine({ on: words, why: t.tookOver.why }), 'restart')
        : `${taskFirst(t)}\n\n${handOverLine({ from: name(from), why: t.tookOver.why, ...(await this.soFar(t, key, name(from))) })}`
      // the pane the backup goes in is opened before the one it takes over from closes (agents.ts restart): herdr closes
      // a task's worktree space with its agent's last pane, and a hand-over that closed it left the backup nowhere to
      // start (SHE-166)
      try {
        await this.launch(t, undefined, undefined, h, async () => first)
      } catch (e) {
        // a space or pane herdr no longer has, closed while the backup started: its worktree's space is opened again
        // and the backup starts once more there, before the task waits for you
        if (!missing(e)) throw e
        this.agents.restore(key, rec0)
        await this.launch(t, first, await this.wt.reopen(home, t.worktree!, labelOf(t)), h)
      }
      // the backup is up: no restart takes this takeover again
      t.handover = undefined
      this.saveNow()
      const card = `takeover:${t.id}:${t.tookOver.at}`
      const text = backupCardWords({ from: name(from), to: name(to), words, same, why: t.tookOver.why })
      this.chats.post(key, { id: card, card: { id: card, text } })
      // a lasting one: the primary it ran out of is what the watch asks about later (return.ts). A note that can't be
      // written must never undo the takeover that just went in. An error that passes by itself (holdUntil) is no outage
      // yet: the model it left is held out for a while, so the tasks that start meanwhile go on their backups too instead
      // of each spending its own tries on it, and the watch takes the takeover in once that is over (source.ts adopt)
      if (holdUntil || lasting)
        try {
          if (holdUntil) this.holdModel?.(ran, holdUntil)
          else this.noteTookOver?.(t, ran, h, t.tookOver.why)
        } catch (e) {
          console.error(`shepherdr: couldn't keep that ${t.id} runs on a backup: ${(e as Error).message}`)
        }
    } catch (e) {
      // the backup didn't start: the task says why, with the chain as it was (no takeover counted and no hand-over kept,
      // so a later one tries the same backup again) and "No backup agent took over" in its chat rather than silence. A
      // start refused before it got going (a cap, a worktree) left the run it takes over from exactly as it was
      t.trouble = troubleOf(e)
      t.tookOver = prior
      t.handover = undefined
      this.agents.restore(key, rec0)
      stuck()
      this.noBackup(key, troubleOf(e))
    } finally {
      this.handing.delete(t.id)
      this.unclaim(key)
      this.settle(t)
    }
  }

  /**
   * The backup agent a role's agent gets when it can't go on, by Settings at this level: its CLI, and the model and effort
   * it starts on (each backup's own pair: the tasks' on backup.model and backup.effort, the coordinators' on
   * coordinator.fallbackModel and coordinator.fallbackEffort, read from the tasks' pair while that one is at default).
   * `own` is what one task keeps for itself (task add --set), read before the space's. Nothing when the backup is off,
   * not installed, or set to a model that CLI doesn't have; `why` says why a backup the human set can't go in (its
   * words in that chat), nothing when there is no backup at all.
   */
  backupFor(role: 'task' | 'coordinator', space?: string, own?: Record<string, string>): { to?: { kind: string; model?: string; effort?: string }; why?: string } {
    const first = this.backupsFor(role, space, own)[0]
    return first?.n === 1 ? { ...(first.to ? { to: first.to } : {}), ...(first.why ? { why: first.why } : {}) } : {}
  }

  /** every backup of a role's chain that is on, in turn (n: its place, 1 for Backup 1), each as backupFor says it: the
   *  harness it goes in on, or why it can't. Backup 1's model follows the tasks' pair as it always did (backupModelOf);
   *  the 2nd to the 10th read their own */
  backupsFor(role: 'task' | 'coordinator', space?: string, own?: Record<string, string>, level?: PriorityLevel): BackupPlan[] {
    const get = (key: string) => own?.[key] ?? this.settings.get(key, space)
    // a task of a priority with a chain of its own has that chain's backups only, never Normal's; backups this one task keeps
    // for itself (task add --set task.fallback…) are its own choice, which wins over its priority
    const raised = role === 'task' && this.settings.levelOwns('task', level, space) && !Object.keys(own ?? {}).some((k) => BACKUP_KEYS.includes(k)) ? raisedLevelOf(level) : undefined
    if (raised)
      return levelPairs('task', raised)
        .slice(1)
        .flatMap((p, i): BackupPlan[] => {
          const n = i + 1
          const to = kindOf(get(p.cli))
          if (!to) return []
          const them = CLI_NAME[to] ?? to
          if (!this.installed(to)) return [{ n, why: `${them} isn't installed on this machine` }]
          const model = get(p.model)
          const row = `Settings → Models → Priority → Tasks · ${raised === 'high' ? 'High' : 'Critical'} → ${n === 1 ? 'Backup' : `Backup ${n}`} model`
          if (model.toLowerCase() !== 'default' && knowsModels(to) && !findModel(to, model)) return [{ n, why: `${them} has no model ${model}: ${row} is set to one it doesn't have` }]
          return [{ n, to: { kind: to, ...this.settings.pairModel(p, to, space, get) } }]
        })
    return chainPairs(role).flatMap((p, i): BackupPlan[] => {
      const n = i + 1
      const to = kindOf(get(p.cli))
      if (!to) return []
      const them = CLI_NAME[to] ?? to
      if (!this.installed(to)) return [{ n, why: `${them} isn't installed on this machine` }]
      const { model, row } = n === 1 ? backupModelOf(role, get) : { model: get(p.model), row: `${role === 'task' ? 'Tasks' : 'Coordinators'} → Backup ${n} model` }
      if (model.toLowerCase() !== 'default' && knowsModels(to) && !findModel(to, model)) return [{ n, why: `${them} has no model ${model}: ${row} is set to one it doesn't have` }]
      return [{ n, to: { kind: to, ...this.settings.modelOf(p.name, to, space, get) } }]
    })
  }

  /** the harnesses a role's chain goes in on, in turn: what the way back counts as being on a backup (source.ts) */
  backupHarnesses(role: 'task' | 'coordinator', space?: string, own?: Record<string, string>, level?: PriorityLevel) {
    return this.backupsFor(role, space, own, level).flatMap((p) => (p.to ? [p.to] : []))
  }

  /** no backup went in, and the human set one: its chat says why, so a backup that can't go leaves no silence */
  private noBackup(key: string, why?: string) {
    if (why) {
      // one card per reason: a cut that comes again says the same thing in the same card
      const id = `backup:${key}:${why}`
      this.chats.post(key, { id, card: { id, text: `No backup agent took over: ${why}.` } })
    }
    const t = this.task(key.split('/')[0])
    if (t && key === this.key(t)) this.settle(t)
  }

  /** what a backup agent is told was done: the branch's commits, what lies uncommitted, the chat's last messages */
  private async soFar(t: TaskRec, key: string, them: string) {
    const out = async (...args: string[]) => {
      const r = await G.git(t.worktree!, ...args)
      return r.ok ? r.out.split('\n').filter(Boolean).slice(0, 20).join('\n') : ''
    }
    return { commits: await out('log', '--oneline', `${t.base}..HEAD`), changes: await out('status', '--short'), chat: recentChat(this.chats.chat(key).messages, them, taskFirst(t).trim()) }
  }

  private troubled(t: TaskRec, e: unknown) {
    t.trouble = troubleOf(e)
    this.settle(t)
  }

  /* ---------- what agents report ---------- */

  /** the agent's plan: a card in its chat; your answer goes back to it as a chat line */
  async plan(id: string, steps: string[]) {
    const t = this.req(id)
    t.plan = steps
    const q: Question = {
      id: `plan:${t.id}:${Date.now()}`,
      title: `Plan for ${t.id}`,
      kind: 'Plan',
      steps,
      choices: [{ label: 'Approve the plan' }, { label: 'Send it back with a note' }],
      noteRequiredFor: 1,
      to: `${t.id} agent`,
    }
    this.chats.post(this.key(t), { id: q.id, question: q })
    this.saveNow()
  }

  /** the agent's own progress (shepherdr status): its line, how far through the task, the minutes left if it said */
  report(id: string, msg: string, progress: number, left?: number) {
    const t = this.req(id)
    if (ended(t)) throw new Error(`${t.id} is Done already (${t.closed ? 'nothing to merge' : 'merged'})`)
    // reported done: nothing shows, and a line kept now would come back stale once it works again
    if (t.reported) throw new Error(`${t.id} is Ready: no progress shows until it works again.`)
    const at = Date.now()
    this.heard.set(t.id, at)
    t.report = { msg: fitStatus(msg), progress, left, at, pausedAt: this.statusOf(t) === 'need' ? at : undefined }
    this.saveSoon()
    return t.report
  }

  /* ---------- review rounds ---------- */

  /**
   * The most review rounds its brief asks for: the rounds it said when the task was added, and any its coordinator
   * added past them (one, and only once those were used).
   */
  roundsOf(t: TaskRec) {
    return (t.rounds ?? this.settings.ways(this.places.space(t.project)?.name).rounds) + (t.reviewsAdded ?? 0)
  }

  /** rounds counted against the brief's cap: rebase reviews and rounds given back (their reviewer reviewed nothing) are
   *  kept out of this number everywhere they show */
  normalReviews(t: TaskRec) {
    return (t.reviews ?? 0) - (t.rebaseReviews ?? 0) - (t.lostReviews ?? 0)
  }

  /** the review rounds it has left, as its agent counted them (shepherdr review). Rebase reviews are kept out:
   *  a base that moves again must never push a task into review-more, whatever the brief's round limit says */
  reviewsLeft(t: TaskRec) {
    return this.roundsOf(t) - this.normalReviews(t)
  }

  /**
   * `shepherdr review <id>`: the round is counted and its reviewer chosen by the caps, from the task's reviewer chain (its
   * own reviewer, then its backups in turn: choose.ts). Its reviewer is leased for the round, until `shepherdr review
   * --done` (reviewDone) or the end of the task's step (endReview). When every reviewer of the chain is full or out, the
   * round waits, up to reviewDeadline (as shepherdr merge does), for one to free; then it is not counted yet: the
   * answer says so, and retryReviews counts it and names the reviewer once one is free.
   */
  async reviewRound(id: string): Promise<Round | { wait: Blocked<ReviewStep>[] }> {
    const t = this.req(id)
    if (ended(t)) throw new Error(`${t.id} is Done already: it has no review to run`)
    const last = lastReviewedOf(t.reviewed, t.worktree ?? '') ?? t.reviewed?.at(-1)
    const head = t.worktree ? G.head(t.worktree) : undefined
    const delta = last && head && t.worktree ? await this.ownDelta(t, last.commit, head, t.base ?? 'main') : undefined
    const rebase = delta?.kind === 'base'
    if (rebase) t.reviewDelta = delta!.lines.slice(0, 40) // the prompt shows at most this many; do not save thousands
    if (!rebase && this.reviewsLeft(t) <= 0) throw new Error(this.roundsUsed(t))
    const deadline = Date.now() + this.reviewDeadline
    // retryReviews leaves a round alone while this call waits for it
    this.reviewLive.add(t.id)
    try {
      for (;;) {
        const a = this.attemptRound(t, rebase)
        // every reviewer blocked: no round is counted and nothing is waited for (reviewWaitWords says so)
        if (!('wait' in a) || !this.atReviewStep(t) || allBlocked(a.wait)) return a
        const left = deadline - Date.now()
        if (left <= 0) {
          t.reviewWait = { since: Date.now(), ...(rebase ? { rebase: true } : {}) }
          this.saveNow()
          return a
        }
        await Bun.sleep(Math.min(this.reviewPoll, left))
        if (!this.atReviewStep(t)) return a
      }
    } finally {
      this.reviewLive.delete(t.id)
    }
  }

  /** the round already counted and still leased for this task, when its agent asks `review --run` after `review`.
   *  Running the pane for that round must not count a second one; without this (an agent that went straight to --run)
   *  the command counts the round itself as before. */
  activeRound(id: string): Round | undefined {
    return this.reviewing.get(id)?.round
  }

  /** one try at a round: the first reviewer of its chain with room under the caps and not out is leased and the round
   *  counted, or the wait names each reviewer that cannot run (choose.ts). A round that replaces an unreleased one ends it */
  private attemptRound(t: TaskRec, rebase = false): Round | { wait: Blocked<ReviewStep>[] } {
    this.endReview(t.id)
    const c = this.reviewChoice(t)
    if ('wait' in c) return { wait: c.wait }
    const { n, h } = c.harness
    const key = keyOf(h.kind, h.model)
    const since = Date.now()
    t.reviews = (t.reviews ?? 0) + 1
    if (rebase) t.rebaseReviews = (t.rebaseReviews ?? 0) + 1
    t.reviewWait = undefined
    // from the first round on, the final commit must be one a round was recorded on (shepherdr review --done), and this
    // round is kept past its lease, so a --done after a restart still records the commit it reviewed. The commit is
    // HEAD now, before the reviewer starts: a fix committed later in the turn is not what it read
    const commit = t.worktree ? G.head(t.worktree) : undefined
    t.reviewGate = true
    t.reviewLast = { round: t.reviews, reviewer: h, since, ...(commit ? { commit } : {}), ...(rebase ? { rebase: true } : {}) }
    this.saveNow()
    this.lease(`review:${t.id}`, 'reviewer', key, this.nameOf(t) ?? '')
    const why = n > 0 ? c.skipped.find((b) => b.harness.n === 0) : undefined
    const round: Round = { round: t.reviews, rounds: this.roundsOf(t), reviewer: h, n, key, ...(why ? { why } : {}), ...(rebase ? { rebase: true } : {}) }
    this.reviewing.set(t.id, { since, round, ...(commit ? { commit } : {}) })
    // The prompt is Shepherdr's now (SHE-183): write it when the round is counted, so a round woken later when a
    // reviewer frees has its prompt ready too, and every CLI (and a subagent fallback) gets the same file.
    writeReviewerPrompt({
      id: t.id,
      round: round.round,
      title: t.title,
      // only the coordinator's words, not the Settings block a brief ends with: that is the task agent's orders, and
      // telling a read-only reviewer to run `shepherdr review` or switch reviewers is worse than useless
      brief: splitBrief(t.desc ?? '')[0] || t.title,
      base: t.base ?? 'main',
      worktree: t.worktree ?? '',
      // a later round reads what changed since the last reviewed commit first, with the whole change for context
      since: lastReviewedOf(t.reviewed, t.worktree ?? '')?.commit,
      // a later round checks the fixes of the last recorded round's findings, when Shepherdr kept them
      earlier: earlierRound(t.id, t.reviewed),
      mustFix: this.mustFixOf(t),
      rebase: rebase || undefined,
      delta: rebase ? t.reviewDelta : undefined,
      privacy: privatePrompt('', this.settings.instructions('reviewer', this.nameOf(t) ?? '')),
    })
    return round
  }

  /** the reviewers a task's rounds may use, in order: its own (task add's reviewer, else Settings', or its priority's own),
   *  then its backups in turn (the task's --set, else its priority's own where it has a chain, else its space's and the
   *  machine's: reviewerBackups) */
  reviewChain(t: TaskRec): ReviewStep[] {
    const space = this.nameOf(t) ?? ''
    const level = priorityLevelOf(t.priorityLevel)
    const own = t.reviewer ?? this.settings.harness('reviewer', space, level)
    return [{ n: 0, h: own, ...this.allowed(t, own) }, ...this.settings.reviewerBackups(space, t.set, level).map((h, i) => ({ n: i + 1, h }))]
  }

  /** the reviewer a round would run with now, under the caps and out (choose.ts); the task's own run is the one asking, so
   *  it is not held against its reviewer */
  private reviewChoice(t: TaskRec): Choice<ReviewStep> {
    return this.decide(this.nameOf(t) ?? '', this.chainOptions(this.reviewChain(t)), t.id, [], undefined, 'new', this.levelOf(t))
  }

  /** whether a task is still at the step its review belongs to: not ended, reported, stopped or archived. A merge
   *  stopped on a conflict parks a 'rebase' landing and sends the task back to its agent by hand: a review of the
   *  rebased commit belongs to that turn, even though it reported done before the merge, so its round may wait for a
   *  reviewer and be counted when one frees instead of being dropped (SHE-205). */
  private atReviewStep(t: TaskRec) {
    if (ended(t) || t.stopped || t.archived) return false
    return !t.reported || t.landing?.step === 'rebase'
  }

  /** `shepherdr review <id> --done`: the round's review has finished, so its reviewer is free again (no round is counted),
   *  and the commit it reviewed is recorded on the task: round, commit and reviewer. That is the branch's HEAD when the
   *  round was counted, which is what its reviewer was sent to read, never a fix committed after it; `--commit` names
   *  another commit when the round read an earlier one. A round that reviewed nothing is reviewFailed's, not this. A round
   *  that waits for a reviewer is counted when one frees, as before */
  reviewDone(id: string, commit?: string): boolean {
    const t = this.req(id)
    const open = this.reviewing.get(t.id)
    const had = !!open
    const head = t.worktree ? G.head(t.worktree) : undefined
    const named = commit ? G.resolveCommit(t.worktree ?? '', commit, head ?? '') : undefined
    if (commit && !named) throw new Error(`--commit ${commit} is not a commit on ${t.id}'s branch (HEAD or before it)`)
    this.endReview(t.id)
    // the round its lease held, or the newest one it counted before the lease ended (a restart, REVIEW_TIMEOUT): either
    // way the commit that round read is recorded, once per round
    const done = open?.round ? { round: open.round.round, reviewer: open.round.reviewer, since: open.since, commit: open.commit, rebase: open.round.rebase } : t.reviewLast
    // a named commit is the one the round read, or one before it: never a fix committed after the reviewer started
    if (named && done?.commit && named !== done.commit && !G.isAncestor(t.worktree ?? '', named, done.commit))
      throw new Error(`--commit ${commit} is not the commit ${t.id}'s round reviewed (${done.commit.slice(0, 7)}) or one before it`)
    const at = named ?? done?.commit
    if (at && done && !(t.reviewed ?? []).some((r) => r.round === done.round)) {
      ;(t.reviewed ??= []).push({ round: done.round, commit: at, reviewer: done.reviewer, at: done.since, ...(done.rebase ? { rebase: true } : {}) })
      // a round given back that was recorded after all reviewed something: it counts again
      if (t.reviewLast?.round === done.round && t.reviewLast.lost) {
        t.reviewLast.lost = undefined
        t.lostReviews = Math.max(0, (t.lostReviews ?? 0) - 1)
      }
      // the fix Shepherdr said was not reviewed again is reviewed now, when this round's commit is it or comes after it
      if (t.unreviewed && (at === t.unreviewed.head || G.isAncestor(t.worktree ?? '', t.unreviewed.head, at))) t.unreviewed = undefined
    }
    t.reviewDelta = undefined
    this.saveNow()
    if (had) this.retryReviews()
    return had
  }

  /**
   * The round's reviewer reviewed nothing: it gave an error, was cut off or wrote no findings (`shepherdr review <id>
   * --run` ends so by itself, `--done --failed` says it for a headless round). Its reviewer is free again and no commit is
   * recorded, and the round is given back: it does not count against the brief's Review rounds, so a reviewer that fails
   * does not use up the rounds a task has (a round in 20 of the recent ones did). At most LOST_ROUNDS_MAX rounds of one task
   * are given back, so a reviewer that always fails cannot keep a task reviewing for ever; past that it counts. A lease
   * that merely timed out (sweepReviews) stays counted, as a short rebase review never was, and a round already
   * recorded or given back is not given back twice.
   */
  reviewFailed(id: string): Lost {
    const t = this.req(id)
    const had = this.reviewing.has(t.id)
    this.endReview(t.id)
    const last = t.reviewLast
    const lost = t.lostReviews ?? 0
    const freed = had ? ({ freed: true } as const) : {}
    let verdict: Lost
    if (!last) verdict = { why: 'none', lost, ...freed }
    else if ((t.reviewed ?? []).some((r) => r.round === last.round)) verdict = { why: 'recorded', round: last.round, lost, ...freed }
    else if (last.lost) verdict = { why: 'again', round: last.round, lost, ...freed }
    else if (last.rebase) verdict = { why: 'rebase', round: last.round, lost, ...freed }
    else if (lost >= LOST_ROUNDS_MAX) verdict = { why: 'bound', round: last.round, lost, ...freed }
    else {
      t.lostReviews = lost + 1
      last.lost = true
      verdict = { why: 'given', round: last.round, lost: lost + 1, ...freed }
    }
    t.reviewDelta = undefined
    this.saveNow()
    if (had) this.retryReviews()
    return verdict
  }

  /** what a task's agent is told after a round whose reviewer reviewed nothing: whether it counted, and what to do next */
  lostWords(id: string, r: Lost) {
    const t = this.req(id)
    const rounds = this.roundsOf(t)
    const again = `Run \`shepherdr review ${id}\` again; where that reviewer cannot run at all (out of allowance, signed out, its model is gone), review with the backup your Reviewer line names.`
    switch (r.why) {
      case 'given':
        return `Round ${r.round} reviewed nothing (its reviewer gave no review), so it is not counted against your ${rounds} Review rounds (${this.normalReviews(t)} of ${rounds} used; ${r.lost} of the at most ${LOST_ROUNDS_MAX} such rounds given back). ${again}`
      case 'bound':
        return `Round ${r.round} reviewed nothing, but ${r.lost} rounds of ${id} were given back already, the most one task gets, so this one counts (${this.normalReviews(t)} of ${rounds} used). ${this.reviewsLeft(t) > 0 ? again : this.roundsUsed(t)}`
      case 'rebase':
        return `This short rebase review reviewed nothing; it was never counted against your Review rounds. ${again}`
      case 'recorded':
        return `Round ${r.round} is recorded on a commit already: it reviewed something, so nothing is given back.`
      case 'again':
        return `Round ${r.round} was given back already. ${again}`
      default:
        return `No review round of ${id} is counted yet: nothing to give back.`
    }
  }

  /** the Must fix level its brief names, else its --set and Settings': the bar between a finding its agent fixes and one it
   *  leaves as a follow-up (a later round's reviewer is told it) */
  private mustFixOf(t: TaskRec) {
    return briefMustFix(t.desc ?? '') ?? this.settings.ways(this.nameOf(t), t.set).mustFix
  }

  /** whether this task's brief still asks for a review: its own Review line wins, then its --set, then Settings */
  private reviewOn(t: TaskRec) {
    return briefReview(t.desc ?? '') ?? this.settings.ways(this.nameOf(t), t.set).review
  }

  /**
   * `shepherdr ready` and `shepherdr merge` refuse a final commit no round was recorded on, when the brief asks for a
   * review and the task has records (a task from before them is left as it was). No new round is needed for the commit
   * a round was recorded on, for a tree identical to one reviewed, for clean merges of the base onto a reviewed commit,
   * or for the same change of its own against a moved base (a rebase Shepherdr or the agent made, its own diff as it was
   * reviewed). A brief that says no review needs none. The refusal names the last reviewed commit and what came after it.
   * When the own diff differs only through a rebase/merge of the base, the refusal offers a short rebase review of just
   * that delta, counted apart from the brief's rounds; a dropped own change is named and refused instead.
   * Once every round is used, a final commit with work of its own after the last reviewed one is taken (upstream's #1557:
   * the rounds are the number the human asked for, and the fix of the last findings must not cost a round of its own). It
   * is never taken silently: Shepherdr puts a line in the task's Facts (factsOf) and on its chat's card (settleUnreviewed),
   * and a round the human adds later (review-more) is judged like any other.
   */
  async reviewGate(t: TaskRec): Promise<string | undefined> {
    const verdict = await this.reviewVerdict(t)
    if (typeof verdict === 'string') return verdict
    // a task that went in (or whose worktree is gone) keeps the line its merge carried: the gate has nothing left to judge
    if (!verdict && (ended(t) || !t.worktree || !existsSync(t.worktree))) return
    this.settleUnreviewed(t, verdict)
  }

  /** reviewGate's judgment: the refusal, the line for a final commit taken unreviewed, or nothing (reviewed, or no review) */
  private async reviewVerdict(t: TaskRec): Promise<string | Unreviewed | undefined> {
    if (!t.reviewGate || !this.reviewOn(t) || !t.worktree || !existsSync(t.worktree)) return
    const base = t.base ?? 'main'
    const h = await G.git(t.worktree, 'rev-parse', 'HEAD')
    if (!h.ok) return
    if ((await G.aheadCount(t.worktree, base)) === 0) return
    const recs = t.reviewed ?? []
    const head = h.out
    if (recs.some((r) => r.commit === head)) return
    const tree = await G.git(t.worktree, 'rev-parse', `${head}^{tree}`)
    // its tree is the base's: nothing of its own to merge, so nothing to review
    const baseTree = await G.git(t.worktree, 'rev-parse', `${await G.mergeBase(t.worktree, base)}^{tree}`)
    if (tree.ok && baseTree.ok && tree.out === baseTree.out) return
    // the very tree a round was recorded on (a commit and its revert, a rebase that replayed it unchanged) needs no round
    if (tree.ok) {
      for (const r of recs) {
        const seen = await G.git(t.worktree, 'rev-parse', `${r.commit}^{tree}`)
        if (seen.ok && seen.out === tree.out) return
      }
    }
    const last = lastReviewedOf(recs, t.worktree, head) ?? recs.at(-1)
    if (recs.length && ((await this.baseMergesOnly(t, last!.commit, head, base)) || (await this.sameOwnChanges(t, head, base, recs)))) return
    const delta = last && t.worktree ? await this.ownDelta(t, last.commit, head, base) : undefined
    if (delta?.kind === 'base') return this.rebaseRefusal(t, head, last!, delta.lines)
    if (delta?.kind === 'dropped') return this.droppedRefusal(head, last!, delta.dropped)
    // every round used (its coordinator's added one too): the fix of the last findings goes in, said where it is read
    if (this.reviewsLeft(t) <= 0) return this.unreviewedFix(t, head, lastReviewedOf(recs, t.worktree, head)?.commit)
    return this.reviewRefusal(t, head, last)
  }

  /** the Facts line for a final commit taken because every round was used: how many, and what the unreviewed fix is (the
   *  range after the last reviewed commit, its files and lines) */
  private async unreviewedFix(t: TaskRec, head: string, since?: string): Promise<Unreviewed> {
    const rounds = this.roundsOf(t)
    const used = `all ${rounds} review round${rounds === 1 ? '' : 's'} used`
    if (!since) {
      // a rebase moves the reviewed commit off the branch: there is no range to name then, only the commit it left
      const was = t.reviewed?.at(-1)?.commit
      const why = was ? `the last reviewed commit ${was.slice(0, 7)} is no longer on this branch` : 'no round was recorded on it'
      return { head, text: `review: ${used}; the final commit ${head.slice(0, 7)} was not reviewed (${why})` }
    }
    const stat = (await G.git(t.worktree!, 'diff', '--shortstat', since, head)).out
    const n = (re: RegExp) => Number(stat.match(re)?.[1] ?? 0)
    const files = n(/(\d+) files? changed/)
    const size = files ? `, ${files} file${files === 1 ? '' : 's'}, +${n(/(\d+) insertions?\(\+\)/)} -${n(/(\d+) deletions?\(-\)/)}` : ''
    return { head, since, text: `review: ${used}; the last fix (${since.slice(0, 7)}..${head.slice(0, 7)}${size}) was not reviewed again` }
  }

  /** what the gate found about a final commit taken unreviewed, kept on the task: the line for its Facts, once on the
   *  task's chat as a card (the same commit said again says nothing new); nothing found takes the line away, since the
   *  commit it was about is reviewed now, or gone */
  private settleUnreviewed(t: TaskRec, u?: Unreviewed) {
    if (!u) {
      if (!t.unreviewed) return
      t.unreviewed = undefined
      return this.saveSoon()
    }
    if (t.unreviewed?.head === u.head && t.unreviewed.text === u.text) return
    t.unreviewed = u
    const id = `unreviewed:${t.id}:${u.head.slice(0, 7)}`
    this.chats.post(this.key(t), { id, card: { id, task: t.id, text: u.text } })
    this.saveSoon()
  }

  /** a reviewed commit's round still holds: every commit after it (along the first parents) is a clean merge of the base */
  private async baseMergesOnly(t: TaskRec, reviewed: string, head: string, base: string) {
    let c = head
    // back the first parents from HEAD, one commit at a time: it ends at the root, which is no merge of the base's
    for (;;) {
      if (c === reviewed) return true
      const r = await G.git(t.worktree!, 'rev-list', '--parents', '-n', '1', c)
      const parts = r.out.split(/\s+/).filter(Boolean)
      if (!r.ok || parts.length !== 3) return false
      const [, first, other] = parts
      let inBase = false
      for (const ref of [base, `origin/${base}`]) {
        if ((await G.git(t.worktree!, 'merge-base', '--is-ancestor', other, ref)).ok) {
          inBase = true
          break
        }
      }
      if (!inBase) return false
      const merged = await G.git(t.worktree!, 'merge-tree', '--write-tree', first, other)
      const tree = await G.git(t.worktree!, 'rev-parse', `${c}^{tree}`)
      // a resolution that changed the merge's tree, or anything added of its own, is work the review did not see
      if (!merged.ok || !tree.ok || merged.out.split('\n')[0] !== tree.out) return false
      c = first
    }
  }

  /** a commit's own change against the base it is on: each file's header and the lines it adds and takes away, without
   *  line numbers or the unchanged lines around them, which a newer base moves (upstream's own_diff, #1178) */
  private async ownDiff(t: TaskRec, base: string, commit: string) {
    // the base here, or its remote: whichever this branch is on. With neither, nothing is known (undefined)
    for (const ref of [`origin/${base}`, base]) {
      if (!(await G.git(t.worktree!, 'rev-parse', '--verify', '--quiet', ref)).ok) continue
      const diff = await G.git(t.worktree!, 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--binary', '--full-index', `${ref}...${commit}`)
      if (!diff.ok) continue
      // nothing of its own against this base says nothing about the review: the other ref, or no carrying at all
      return diff.out
        .split('\n')
        .filter((l) => l && !l.startsWith('index ') && !l.startsWith('@@ ') && !l.startsWith(' '))
        .join('\n')
    }
  }

  /** the base ref this branch is on, and the commit it forked from: remote first, as ownDiff does */
  private async baseOf(t: TaskRec, base: string, commit: string) {
    for (const ref of [`origin/${base}`, base]) {
      if (!(await G.git(t.worktree!, 'rev-parse', '--verify', '--quiet', ref)).ok) continue
      const fork = await G.git(t.worktree!, 'merge-base', ref, commit)
      if (fork.ok && fork.out) return { ref, fork: fork.out }
    }
  }

  /** a commit's own change against one commit of its base, filtered as ownDiff filters it */
  private async diffFiltered(t: TaskRec, fork: string, commit: string) {
    const diff = await G.git(t.worktree!, 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--binary', '--full-index', fork, commit)
    if (!diff.ok) return undefined
    return diff.out
      .split('\n')
      .filter((l) => l && !l.startsWith('index ') && !l.startsWith('@@ ') && !l.startsWith(' '))
      .join('\n')
  }

  /** the added and taken-away lines of a filtered own diff, per file. A `+++ /dev/null` (a file the change deletes) is
   *  named by the `--- a/` line before it, so deletions stay with their own file instead of the previous one. */
  private byFile(diff: string) {
    type Lines = { added: string[]; removed: string[]; text: string }
    const files = new Map<string, Lines>()
    let cur: Lines | undefined
    let from: string | undefined
    for (const l of diff.split('\n')) {
      if (l.startsWith('diff --git ')) {
        from = undefined
        continue
      }
      if (l.startsWith('--- a/')) {
        from = l.slice(6)
        continue
      }
      if (l.startsWith('+++ ')) {
        const path = l.startsWith('+++ b/') ? l.slice(6) : (from ?? l.slice(4))
        cur = { added: [], removed: [], text: '' }
        files.set(path, cur)
        continue
      }
      if (!cur) continue
      cur.text += `${l}\n`
      if (l.startsWith('+')) cur.added.push(l.slice(1))
      else if (l.startsWith('-')) cur.removed.push(l.slice(1))
    }
    return files
  }

  /** a line's identity when the value its base carries may move: only a full hash (40 or 64 hex) is a placeholder,
   *  never an ordinary string literal — changing a message or a label is a change of its own */
  private lineKey(s: string) {
    return s.trim().replace(/\b[0-9a-f]{40}\b|\b[0-9a-f]{64}\b/g, '#')
  }

  /** the words and symbols of some lines in their order, and apart from them their numbers (digits and spelled out): a
   *  count a resolution recomputed (a total of 796 that became 856, "seven groups" that became "eight") is the same
   *  text, and so is a paragraph wrapped again */
  private words(lines: string[]) {
    const words: string[] = []
    const numbers: string[] = []
    for (const l of lines)
      for (const w of this.lineKey(l).toLowerCase().match(TOKEN) ?? []) {
        if (/^\p{N}/u.test(w) || NUMBER_WORDS.has(w)) numbers.push(w)
        else words.push(w)
      }
    return { words, numbers }
  }

  /**
   * Whether a file's new own lines are a mechanical merge of what the task changed there and what the base changed in the
   * same lines: a conflict between the task's line and the base's (a table's count, a list's new item, a paragraph's
   * numbers) resolved by keeping both. The task's words are all still there, in their order (a paragraph wrapped again
   * keeps them); every inserted run is a contiguous piece of the base line the resolution pairs with; and numbers are
   * paired per line, so a base-moved number may replace the task's on it but a number borrowed from another line, or a
   * task number that vanished without a base number beside it, is work of its own: `a < b` made `b < a`, a 30 made 300,
   * or a word like "not" the base happens to carry inserted on its own, is not a merge.
   */
  private mergedLines(reviewed: string[], now: string[], baseLines: string[]) {
    const was = this.words(reviewed)
    const lines = (ls: string[]) => ls.map((l) => ({ words: this.words([l]).words, numbers: this.words([l]).numbers }))
    const oldLines = lines(reviewed)
    const newLines = lines(now)
    const changed = lines(baseLines)
    // the line of the other side that this one resolves against: the changed line it shares the most words with,
    // preferring the one whose numbers are on it too (a base line moved from 496 to 556 explains 556, not 496)
    const kin = (line: (typeof newLines)[number], pool: typeof newLines) => {
      let best: (typeof newLines)[number] | undefined
      let score = 0
      for (const c of pool) {
        const shared = c.words.filter((w) => line.words.includes(w)).length
        if (shared < 2) continue
        const s = shared * 10 + c.numbers.filter((x) => line.numbers.includes(x)).length
        if (s > score) {
          score = s
          best = c
        }
      }
      return best
    }
    let at = 0
    for (const cur of newLines) {
      const base = kin(cur, changed)
      const baseNumbers = base ? new Set(base.numbers) : new Set<string>()
      // numbers are paired per line: a number the base moved may replace the task's on it, but a number that came
      // from another line, or a task number that vanished without a base number beside it, is work of its own
      const reviewedNumbers = kin(cur, oldLines)?.numbers.slice() ?? []
      const fresh: string[] = []
      for (const x of cur.numbers) {
        const i = reviewedNumbers.indexOf(x)
        if (i >= 0) reviewedNumbers.splice(i, 1)
        else fresh.push(x)
      }
      // only a number the task did not already have can speak for the base; a number they share excuses nothing
      const baseOnLine = fresh.some((x) => baseNumbers.has(x))
      // words that are not the task's next one must be a whole contiguous piece of this line's changed base line; a
      // single inserted word (a negation like "not" the base happens to carry) needs a base number beside it as well
      const runs: string[][] = []
      let run: string[] = []
      for (const w of cur.words) {
        if (at < was.words.length && w === was.words[at]) {
          if (run.length) runs.push(run)
          run = []
          at++
        } else run.push(w)
      }
      if (run.length) runs.push(run)
      const hasRun = (haystack: string[], needle: string[]) => haystack.some((_, i) => needle.every((w, j) => haystack[i + j] === w))
      if (runs.some((r) => !base || (r.length < 2 && !baseOnLine) || !hasRun(base.words, r))) return false
      if ((fresh.length || reviewedNumbers.length) && !baseOnLine) return false
    }
    return at === was.words.length
  }

  /**
   * How HEAD's own change differs from a reviewed one. 'same' is the gate's existing pass; 'base' is only a derived
   * value or a conflict resolution caused by the base moving, and may use a short rebase review outside the cap;
   * 'own' is new work of its own, and 'dropped' is own work a resolution took away. Only 'base' earns a rebase review.
   * A line is base-derived only when the base carries it or changed it between the two forks — not merely because the
   * base touched the same file. Both added and removed lines are compared, so a restored deletion counts as dropped too.
   */
  private async ownDelta(t: TaskRec, reviewed: string, head: string, base: string) {
    const before = await this.baseOf(t, base, reviewed)
    const after = await this.baseOf(t, base, head)
    if (!before || !after) return undefined
    const oldDiff = await this.diffFiltered(t, before.fork, reviewed)
    const newDiff = await this.diffFiltered(t, after.fork, head)
    if (oldDiff === undefined || newDiff === undefined) return undefined
    if (oldDiff === newDiff) return { kind: 'same' as const, dropped: [] as string[], lines: [] as string[] }
    const baseDiffs = new Map<string, string>()
    const baseDiff = async (file: string) => {
      if (!baseDiffs.has(file)) baseDiffs.set(file, (await G.git(t.worktree!, 'diff', before.fork, after.fork, '--', file)).out)
      return baseDiffs.get(file)!
    }
    // a line is explained by the base when the base now carries that exact line (a hash it derived) or changed it
    const fromBase = async (file: string, line: string) => {
      const k = this.lineKey(line)
      if ((await G.git(t.worktree!, 'show', `${after.fork}:${file}`)).out.split('\n').some((x) => this.lineKey(x) === k)) return true
      return (await baseDiff(file)).split('\n').some((x) => (x.startsWith('+') || x.startsWith('-')) && this.lineKey(x.slice(1)) === k)
    }
    // a deletion is explained only when the base took that line away too: if the base still carries it, a resolution
    // that undid the task's deletion dropped work of its own
    const fromBaseRemoved = async (file: string, line: string) => {
      const k = this.lineKey(line)
      if (!(await G.git(t.worktree!, 'show', `${after.fork}:${file}`)).out.split('\n').some((x) => this.lineKey(x) === k)) return true
      return (await baseDiff(file)).split('\n').some((x) => x.startsWith('-') && this.lineKey(x.slice(1)) === k)
    }
    const was = this.byFile(oldDiff)
    const now = this.byFile(newDiff)
    const dropped: string[] = []
    const lines: string[] = []
    let own = false
    const delta = (a: string[], b: string[]) => [...a.filter((l) => !b.includes(l)).map((l) => `- ${l}`), ...b.filter((l) => !a.includes(l)).map((l) => `+ ${l}`)]
    const check = async (file: string, missing: string[], appeared: string[], next: string[], missingOk = fromBase) => {
      for (const l of missing) {
        // a resolution keeping the task's line under another value, or a line the base explains, loses no work
        if (next.some((x) => this.lineKey(x) === this.lineKey(l))) continue
        if (await missingOk(file, l)) continue
        dropped.push(l)
      }
      for (const l of appeared) {
        if (await fromBase(file, l)) continue
        if (missing.some((m) => this.lineKey(m) === this.lineKey(l))) continue // a conflict resolution's new value
        own = true
      }
    }
    for (const [file, old] of was) {
      const next = now.get(file) ?? { added: [], removed: [], text: '' }
      const missingAdded = old.added.filter((l) => !next.added.includes(l))
      const appearedAdded = next.added.filter((l) => !old.added.includes(l))
      const missingRemoved = old.removed.filter((l) => !next.removed.includes(l))
      const appearedRemoved = next.removed.filter((l) => !old.removed.includes(l))
      lines.push(...[...delta(old.added, next.added), ...delta(old.removed, next.removed)].map((l) => `${file}: ${l}`))
      // a line the task replaced that the base changed since is a conflict; its resolution, when it only merges the two sides,
      // loses nothing of the task's and adds nothing of its own (mergedLines). The pool is the base's own changed lines,
      // not the lines HEAD newly drops: the latter are what the resolution did, not what the base moved.
      // only what the base now carries can explain a resolution: its removed lines are the old text, not its move
      const baseChanged = (await baseDiff(file))
        .split('\n')
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => l.slice(1))
      if (!(missingRemoved.length && missingAdded.length && appearedAdded.length && baseChanged.length && this.mergedLines(missingAdded, appearedAdded, baseChanged)))
        await check(file, missingAdded, appearedAdded, next.added)
      await check(file, missingRemoved, appearedRemoved, next.removed, fromBaseRemoved)
    }
    // a file new to the own diff gets the same per-line check, even when the base touched it: a new own line there
    // and a deletion of a base file (including the whole file) are both work the review has not seen
    for (const [file, next] of now) {
      if (was.has(file)) continue
      lines.push(...next.added.map((l) => `${file}: + ${l}`), ...next.removed.map((l) => `${file}: - ${l}`))
      for (const l of next.added) if (!(await fromBase(file, l))) own = true
      for (const l of next.removed) if (!(await fromBaseRemoved(file, l))) own = true
    }
    // a diff whose lines we could not parse (a binary patch, a mode change) is never excused as a base move
    if (own || !lines.length) return { kind: 'own' as const, dropped, lines }
    if (dropped.length) return { kind: 'dropped' as const, dropped, lines }
    return { kind: 'base' as const, dropped, lines }
  }

  /**
   * HEAD's own change against the base is the one a round reviewed, for any of its records: the review holds across a
   * merge of the base whose conflicts were resolved keeping both sides, and across a clean rebase, whatever git's own
   * merge machinery made of it. Anything changed of its own since a round — or a resolution that moved its own lines —
   * differs, and needs a round.
   */
  private async sameOwnChanges(t: TaskRec, head: string, base: string, recs: Reviewed[]) {
    const mine = await this.ownDiff(t, base, head)
    if (!mine) return false
    for (const r of recs.slice(-10)) if ((await this.ownDiff(t, base, r.commit)) === mine) return true
    return false
  }

  /** a rebase/merge of the base changed only derived values or a conflict resolution: a short review of that delta is
   *  enough, and it is counted apart from the brief's rounds, so another base move can never strand the task */
  private rebaseRefusal(t: TaskRec, head: string, last: Reviewed, lines: string[]) {
    const shown = lines
      .slice(0, 8)
      .map((l) => `    ${l}`)
      .join('\n')
    return (
      `Review is on and your final commit ${head.slice(0, 7)} differs from the last reviewed commit ${last.commit.slice(0, 7)} only where the base moved` +
      ` (a derived value or a conflict resolution). Run shepherdr review ${t.id}: it opens a short review of just that delta, counted apart from your Review rounds.` +
      ` The lines of your own diff the base moved are:\n${shown}\n` +
      `See git diff ${last.commit.slice(0, 7)}..HEAD for the commits. If that review finds the rebase dropped work of your own, restore it and take a normal round instead.`
    )
  }

  /** a conflict resolution took away an own addition: no rebase review for it — the work must come back first */
  private droppedRefusal(head: string, last: Reviewed, dropped: string[]) {
    const lines = dropped
      .slice(0, 8)
      .map((l) => `    ${l}`)
      .join('\n')
    return (
      `Review is on and your final commit ${head.slice(0, 7)} is not reviewed (last round on ${last.commit.slice(0, 7)}): its rebase dropped` +
      ` work of your own, so a short rebase review is not offered. Restore these lines from the reviewed change, then take a normal round:\n${lines}` +
      `\nSee git diff ${last.commit.slice(0, 7)}..HEAD.`
    )
  }

  /** the refusal's words: which commit is unreviewed, the last round's commit, what came after, and how to fix it */
  private reviewRefusal(t: TaskRec, head: string, last?: Reviewed) {
    const delta = last
      ? ` What came after it: ${G.oneline(t.worktree!, `${last.commit}..${head}`).join('; ') || 'no new commits on this branch'}; see git diff ${last.commit.slice(0, 7)}..HEAD.`
      : ' No round has been recorded on this task yet.'
    const what = `your final commit ${head.slice(0, 7)} is not reviewed${last ? ` (last round on ${last.commit.slice(0, 7)})` : ''}.${delta}`
    const how = `Have it reviewed (shepherdr review ${t.id}), fix what must be fixed, record the round on the reviewed commit with \`shepherdr review ${t.id} --done\`, then run ready again.`
    return `Review is on and ${what} ${how} ${this.reviewsLeft(t)} of ${this.roundsOf(t)} rounds left.`
  }

  /** the lease of a task's review ends: its reviewer is free (the round is over, or its step is) */
  private endReview(id: string) {
    this.reviewing.delete(id)
    this.unlease(`review:${id}`)
  }

  /**
   * A round that waited for a reviewer is counted, and its reviewer named, as soon as one of its chain is free: looked at with
   * every health look (as the advisor's questions are). Its agent is woken with the answer in a message. Never a task that
   * is past its step (reported, stopped, ended, archived), and never one whose command is still waiting for the reviewer.
   */
  retryReviews(): void {
    // a freed reviewer goes to the first task in the shared line, not the first one added: first in line, then the
    // space's priority, then how long its review waited (the same order reviewWaits lists)
    const waiting = this.tasks.filter((t) => !!t.reviewWait && !this.reviewLive.has(t.id)).sort((a, b) => this.reviewOrder(a, b))
    for (const t of waiting) {
      if (!this.atReviewStep(t) || (!t.reviewWait?.rebase && this.reviewsLeft(t) <= 0)) {
        t.reviewWait = undefined
        this.saveNow()
        continue
      }
      const a = this.attemptRound(t, !!t.reviewWait?.rebase)
      if ('wait' in a) continue
      void this.sendBack(t, hidden(`A reviewer is free now. ${this.reviewWords(t.id, a)}`, 'review', { task: t.id }))
    }
  }

  /** the answer to a round that was counted: the reviewer and the words to pass, and why it is not the primary */
  reviewWords(id: string, a: Round) {
    const why = a.why
      ? ` (${a.why.why === 'quota' ? `${chainWords(a.why.harness.h)} is at its quota switch point (${quotaWords(a.why.quota!)})` : a.why.why === 'out' ? `${chainWords(a.why.harness.h)} is out${a.why.until ? ` until ${a.why.until}` : ''}` : a.why.why === 'blocked' ? `${chainWords(a.why.harness.h)} is ${a.why.noModels ? NO_MODELS : a.why.unavailable ? UNAVAILABLE : 'blocked (0 allowed)'}` : `${chainWords(a.why.harness.h)} is at its limit, ${a.why.cap!.count} of ${a.why.cap!.max} at once`})`
      : ''
    const prompt = reviewerPromptPath(id, a.round)
    const t = this.task(id)
    const since = lastReviewedOf(t?.reviewed, t?.worktree ?? '')?.commit
    const label = a.rebase ? `Short rebase review ${a.round} (not counted against your ${a.rounds} Review rounds)` : `Round ${a.round} of ${a.rounds}`
    const earlier = a.rebase ? undefined : earlierRound(id, t?.reviewed)
    const focus = a.rebase
      ? ` It names the ${t?.reviewDelta?.length ?? 0} lines of your own diff the base moved, with the whole change for context.`
      : ` It names both the whole change against the base and ${since ? `this round's change since ${since.slice(0, 7)} (git diff ${since.slice(0, 7)}..HEAD)` : 'what changed since the base'}${earlier?.file ? `, and round ${earlier.round}'s findings to check the fixes against` : ''}.`
    return `${label} counted for ${id}. Review with ${reviewerWords(a.reviewer)} this round${why}. ${focusWords(since, a.round, a.rebase, t?.reviewDelta, earlier, t ? this.mustFixOf(t) : undefined)} Shepherdr wrote this round's reviewer prompt to ${prompt}: pass that file and write no prompt of your own.${focus} Run \`shepherdr review ${id} --run ${prompt}\` to open the reviewer in a herdr pane, wait and close it (it frees the reviewer itself). If it says a pane could not open, run \`${reviewRunLine(a.reviewer)}\` (fill in <out>; <prompt> is that file) and then \`shepherdr review ${id} --done --findings <out>\`, which records the commit this round reviewed and keeps the reviewer's findings for the next round to check your fixes against. A reviewer that errored or wrote nothing reviewed nothing: \`shepherdr review ${id} --done --failed\` gives the round back instead.`
  }

  /** the answer to a round every reviewer of which is full or out: it ends its turn, and is woken with the reviewer */
  reviewWaitWords(id: string, wait: Blocked<ReviewStep>[]) {
    // every reviewer blocked (0 allowed): nothing will free up, so the round is not counted and nothing is waited for
    if (allBlocked(wait)) {
      const b = blockedWords(wait)
      return b.is === 'blocked (0 allowed)'
        ? `No reviewer may run under the limits: every reviewer ${id} may use is blocked (0 allowed). No round is counted, and nothing waits: say in your summary that this review did not run because of the limits, and report without it.`
        : `No reviewer may run: every reviewer ${id} may use is ${b.is}. No round is counted, and nothing waits: say in your summary that this review did not run because of the limits and the available models, and report without it.`
    }
    return `Every reviewer ${id} may use is ${waitWhy(wait)}: ${this.waitIn(wait)}. End your turn now; Shepherdr wakes you here when one is free, with the reviewer to use.`
  }

  /**
   * What holds a reviewer while its round runs ends: its task reported, stopped, ended or archived (the sweep of release,
   * and reviewDone, endReview where they happen), REVIEW_TIMEOUT passed since the round was counted, or its agent's turn
   * ended and REVIEW_TIMEOUT passed without `--done`. Each wait for a reviewer ends with its step as well. A restart keeps
   * no lease (it is in memory, as the advisor's and the other runs' are): a round the restart cut off is over, and the
   * agent's next `shepherdr review` counts and leases a new one.
   */
  private sweepReviews(now: number) {
    for (const [id, r] of [...this.reviewing]) {
      const t = this.task(id)
      if (!t || !this.atReviewStep(t) || now - r.since >= this.reviewTimeout) {
        this.endReview(id)
        continue
      }
      if (this.agents.status(this.key(t)) === 'working') r.idle = undefined
      else if (r.idle === undefined) r.idle = now
      else if (now - r.idle >= this.reviewTimeout) this.endReview(id)
    }
    for (const t of this.tasks) {
      if (!t.reviewWait || this.atReviewStep(t)) continue
      t.reviewWait = undefined
      this.saveNow()
    }
  }

  /** what a task out of review rounds is told: the rounds are the number the human asked for, so its agent never asks for
   *  another or waits on one; the fix of the last findings goes in with ready, and Shepherdr says in the Facts that it was
   *  not reviewed again. Only the human adds one, through its coordinator (upstream's #1557) */
  private roundsUsed(t: TaskRec) {
    return `All ${this.roundsOf(t)} of ${t.id}'s review rounds are used: that is the number the human asked for, so there is no round to run. Fix what the last round found at or above Must fix, commit, run the checks and say ready (shepherdr ready ${t.id}) without another round: Shepherdr notes in the Facts that the last fix was not reviewed again. Never ask for or wait on another round: only the human adds one, through ${this.spaceName(t)}'s coordinator (shepherdr task review-more ${t.id}), and it then arrives in your chat.`
  }

  /** the card an agent asks when its review rounds ran out: its title or choices say it wants another one, whatever
   *  words it chose. An unrelated open ask must not be closed by the coordinator's grant. */
  static isReviewRoundAsk(q?: Question): boolean {
    const words = [q?.title ?? '', ...(q?.choices ?? []).map((c) => c.label)].join(' ')
    return /\breview/i.test(words) && /\b(?:rounds?|passes|iterations?)\b/i.test(words)
  }

  private spaceName(t: TaskRec) {
    return this.places.nameOf(t.project) ?? t.project
  }

  /**
   * Its coordinator gives it exactly one more review round, once its own are used, and its agent hears it in its chat
   * and runs it: the limit is what stops an agent reviewing for ever, so the verb is its coordinator's. `from` is the
   * chat the command carries, which helper/route.pl takes from the caller's live process: a task's agent arrives as
   * `<ID>/Agent` and is refused. A caller that sets SHEPHERDR_CHAT to a live coordinator's chat, or posts to the
   * loopback API itself, arrives as that coordinator: 2.0 proves who a caller is only for secrets (`secret run` and
   * `secret env`, with the launch's own credential), and every coordinator-only verb here (`task delete`, `archive`,
   * `pause`) shares that boundary.
   */
  async reviewMore(id: string, from?: string) {
    const t = this.req(id)
    if (from?.includes('/')) throw new Error(`Only ${t.id}'s coordinator adds a review round, never its own agent: ask your coordinator`)
    // a coordinator of another space (another machine's included) is not this task's
    if (from && from !== t.project) throw new Error(`Only ${this.spaceName(t)}'s coordinator adds ${t.id} a review round, not ${this.places.nameOf(from) ?? from}'s: ask it`)
    // only a merge that is really in flight holds the line: a runner landing or a detached gate run, the same rule
    // youWrote uses. A merge stopped on a conflict parks a 'rebase' landing with nothing running (merge.ts land()),
    // so it must not refuse the round the rebased commit needs, or the task is stuck with no way to get one (SHE-205).
    if (t.landing && t.landing.step !== 'rebase' && (this.runner.landings.has(t.id) || !!t.gateRun))
      throw new Error(
        `${t.id} is on its way into main (${landingLine(t.landing, t.base ?? 'main')}): a review round cannot be added while the merge is in flight. Retry after the merge finishes if it did not go in.`,
      )
    if (ended(t)) throw new Error(`${t.id} is ${t.closed ? 'Done with nothing to merge' : 'merged'}: it needs no more review`)
    // one, ever: using the round it added is the last of them, not room for another
    if (t.reviewsAdded) throw new Error(`${t.id}'s coordinator has already added its one more review round (${this.normalReviews(t)} of ${this.roundsOf(t)} used): there is no second`)
    // a task from before rounds were counted has none: its agent counts the next one, and only then can one be added
    if (this.reviewsLeft(t) > 0)
      throw new Error(
        `${t.id} has used ${this.normalReviews(t)} of ${this.roundsOf(t)} review rounds; it takes one more only once they are all used${t.reviews === undefined ? ` (its agent counts each round: shepherdr review ${t.id})` : ''}`,
      )
    // the parked landing of a merge that stopped on a conflict is not a merge in flight: clear it so the task is back
    // at its agent's step, its row no longer says it is rebasing, and its next review, ready and merge go through.
    // sendBack's youWrote does the same, but the grant itself must leave no parked landing behind (SHE-205).
    if (t.landing?.step === 'rebase') t.landing = undefined
    t.reviewsAdded = (t.reviewsAdded ?? 0) + 1
    const rounds = this.roundsOf(t)
    // the card asking for this round is settled by the grant: nothing of the human's is left to answer, so it must not
    // keep the task Needs you when the agent's next turn ends. Only a card about a review round is settled: an unrelated
    // ask the agent also has open is still the human's (SHE-201).
    this.chats.settleAsk(this.key(t), `Answered by ${this.spaceName(t)}'s coordinator: one more review round added`, Engine.isReviewRoundAsk)
    this.saveNow()
    const text = `Your coordinator added one review round: ${rounds} in all. Run shepherdr review ${t.id}, then review your final commit as your brief says.`
    const cid = `review:${t.id}:${Date.now()}`
    this.chats.post(this.key(t), { id: cid, card: { id: cid, task: t.id, status: 'work', text: `woken: your coordinator added one review round (${rounds} in all)` } })
    await this.sendBack(t, hidden(text, 'review', { task: t.id }))
    return { rounds }
  }

  /**
   * The agent reports done: Ready, waiting for review or merge. A branch with no changes at all (a research task, an
   * answer) has nothing to merge: it is closed, Done at once, and put away once the agent's turn ends. So is one whose
   * work is in its base already, its pull request merged on GitHub by hand among them: Done (merged), never a pull
   * request opened for what is in.
   */
  async done(id: string, summary: string, facts?: string, pr?: string): Promise<{ state: 'ready' | 'closed' | 'merged' | 'ended'; note?: string }> {
    const t = this.req(id)
    if (ended(t)) return { state: 'ended' }
    // --pr: take (or let go of) a pull request already open, checked against this task's repo and base before a push.
    // An empty number releases one taken earlier; without the flag a taken pull request stays taken.
    if (pr !== undefined) await this.takePr(id, pr)
    // #1194: ready reports the task branch's tip; a worktree switched away would publish another branch's work
    const wrong = await this.runner.branchGuard(t)
    if (wrong) throw new Error(wrong)
    // a pull request merged on GitHub by hand only needs marking: its squash merge leaves the branch's commits out of
    // the base, so the review gate below would ask for a round on a change that is already in (SHE-191). Check first.
    if (t.worktree && t.base && existsSync(t.worktree) && (await G.aheadCount(t.worktree, t.base)) > 0) {
      const why = await this.mergedAlready(t).catch(() => null)
      if (why) {
        const r = await this.mergedOnGitHub(t, this.proj(t), why, 20_000)
        return { state: 'merged', note: r.note ?? why }
      }
    }
    // the final commit must be one a round was recorded on: that is the work the human would merge
    const unreviewed = await this.reviewGate(t)
    if (unreviewed) throw new Error(unreviewed)
    // reported: its review is over, and its reviewer is free
    this.endReview(t.id)
    if (summary) t.said = summary
    if (facts) t.facts = facts
    t.reported = true
    t.reportedAt ??= Date.now()
    t.held = undefined
    t.landing = undefined
    t.going = undefined
    // news on its pull request from now on is told to it
    t.watch ??= { since: ghNow() }
    // its job is over: so is what it said of its progress
    t.report = undefined
    if (t.worktree && t.base && existsSync(t.worktree)) {
      const ahead = await G.aheadCount(t.worktree, t.base)
      if (!(await G.dirty(t.worktree)) && ahead === 0) {
        this.markClosed(t)
        if (this.agents.status(this.key(t)) !== 'working') await this.cleanup(t)
        return { state: 'closed' }
      }
    }
    this.saveNow()
    // told once its turn ends: an agent that merges right after never shows as waiting
    this.settleSoon(t)
    // its pull request gets the summary and is ready for review; GitHub away changes nothing here
    if (t.pr && !t.merged) this.readyForReview(t).catch(() => undefined)
    // a final commit taken unreviewed (every round used) is said to its agent too, as it is said in the Facts and on the card
    return { state: 'ready', ...(t.unreviewed ? { note: t.unreviewed.text } : {}) }
  }

  /**
   * Its own work is in its base already, though not as its commits: its pull request was merged on GitHub (by hand
   * too, and a squash merge leaves the branch's commits out of the base), or the work got there some other way. What
   * it would add to the base is what decides, so a branch that only caught up with its base is never this (it has
   * nothing to merge), and neither is one with a commit after the merge. GitHub is asked for the pull request's number
   * alone, never to decide; null when this branch still has work of its own to merge.
   */
  private async mergedAlready(t: TaskRec): Promise<string | null> {
    const wt = t.worktree!
    const base = t.base!
    const p = this.proj(t)
    // the remote's base counts too: a pull request merged on GitHub is in it, and not in the local branch yet. Bounded:
    // a remote that does not answer leaves the local base to decide, never holds its agent's own ready for ever
    await G.sh(['git', 'fetch', '--quiet', 'origin', base], p.path, { timeoutMs: 20_000 }).catch(() => undefined)
    let there = false
    for (const at of [base, `origin/${base}`]) if (await G.inBase(wt, 'HEAD', at)) there = true
    if (!there) return null
    // which pull request it was: only its number, and only when GitHub answers
    const g = t.pr ? await this.hub(p).catch(() => null) : null
    const pr = g ? await this.prOf(t, g, wt).catch(() => null) : null
    const tip = (await G.git(wt, 'rev-parse', 'HEAD')).out
    return pr?.state === 'MERGED' && pr.headRefOid === tip ? `PR #${pr.number} was merged on GitHub` : `its work was in ${base} already`
  }

  private markClosed(t: TaskRec) {
    this.beforeEnd(t)
    Object.assign(t, { closed: true, doneAt: Date.now(), reported: true, landing: undefined, trouble: undefined, stopped: undefined, todo: undefined, scheduled: undefined })
    this.settle(t)
    this.emit('gone', t, true)
  }

  /** what a task that ends by the human's word (closed, or recorded as merged by hand) leaves behind: its gate, and the
   *  start it waited for */
  private beforeEnd(t: TaskRec) {
    this.dropTaskGate(t)
    t.todo = undefined
    t.scheduled = undefined
    clearTimeout(this.later.get(t.id))
  }

  /**
   * The commit a merge made by hand left on the task's base is on it: its full hash. Anything else is refused with why, before
   * a thing is changed: a hash git does not know, or one the base (the remote's too, for a merge made on GitHub) does not hold.
   */
  private async handMergeOn(t: TaskRec, repo: string, base: string, named: string): Promise<string> {
    const sha = (await G.git(repo, 'rev-parse', '--verify', '--quiet', `${named}^{commit}`)).out
    if (!sha) throw new Error(`${named} is no commit in ${repo}: give the commit the merge by hand made on ${base}, as shepherdr task close ${t.id} --merged <sha>`)
    for (const at of [base, `origin/${base}`]) if ((await G.git(repo, 'rev-parse', '--verify', '--quiet', at)).ok && (await G.git(repo, 'merge-base', '--is-ancestor', sha, at)).ok) return sha
    throw new Error(`${sha.slice(0, 7)} is not on ${base}, so ${t.id} was not marked merged: land it on ${base} first (shepherdr line hold, then your merge), or name the commit that did`)
  }

  /**
   * The branch's own work is in its base already: its tip is on it (a merge made by hand, with a merge commit or a
   * fast-forward) and its agent made commits on it, so a task that never changed anything, whose tip the base simply
   * moved past, or that only caught up with its base, is no merge (as upstream's #612 learned the hard way). A squash or
   * a cherry-pick leaves the branch's commits out of the base, which this cannot see: those need the commit named
   * (close --merged).
   */
  private async tipInBase(t: TaskRec, repo: string, base: string): Promise<boolean> {
    if (!t.branch) return false
    const tip = (await G.git(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${t.branch}`)).out
    if (!tip || !(await G.madeCommits(repo, t.branch))) return false
    for (const at of [base, `origin/${base}`]) if ((await G.git(repo, 'rev-parse', '--verify', '--quiet', at)).ok && (await G.git(repo, 'merge-base', '--is-ancestor', tip, at)).ok) return true
    return false
  }

  /**
   * Close a task with nothing to merge: Done with its summary (what it said when ready, else "Nothing to merge"). Its agent
   * stops and its space closes; its worktree and branch go when they hold nothing unsaved or unmerged, else they are
   * kept and said so.
   *
   * A merge made by hand ends it as Merged instead, with what a merge through shepherdr merge records: `merged` names the
   * commit it left on the task's base (checked first, and refused when it is not there), and with none named a branch whose
   * tip is in its base already (merged by hand, by a merge commit or a fast-forward) is taken as merged too.
   */
  async close(id: string, summary?: string, facts?: string, o: { merged?: string } = {}): Promise<{ kept: string[]; merged?: { sha?: string; base: string } }> {
    const t = this.req(id)
    if (ended(t)) throw new Error(`${t.id} is Done already (${t.closed ? 'nothing to merge' : 'merged'})`)
    // a task whose space is gone has no base to look at: it closes as it always did
    const p = o.merged === undefined ? this.places.space(t.project) : this.proj(t)
    const at = p ? { repo: p.path, base: t.base ?? p.base } : undefined
    // looked at before anything stops: a commit that is not there changes nothing
    const sha = o.merged === undefined || !at ? undefined : await this.handMergeOn(t, at.repo, at.base, o.merged)
    const byHand = at && (sha !== undefined || (await this.tipInBase(t, at.repo, at.base)))
    const key = this.key(t)
    if (this.agents.status(key) === 'working') await this.agents.interrupt(key)
    if (summary) t.said = summary
    if (facts) t.facts = facts
    if (at && byHand) {
      this.beforeEnd(t)
      // the commit its branch is checked against when it is put away, as a squash merge's is
      if (sha) t.squash = sha
      await this.markMerged(t, sha ? `${sha.slice(0, 7)} is on ${at.base}` : `its branch was in ${at.base} already`)
      // the agent was interrupted just now: markMerged leaves a turn that is still ending alone, and this puts it away
      const kept = t.cleaned ? (t.kept ?? []) : ((await this.cleanup(t, true))?.kept ?? [])
      return { kept, merged: { ...(sha ? { sha } : {}), base: at.base } }
    }
    this.markClosed(t)
    // putting it away closes the agent too, after looking at its work
    return { kept: (await this.cleanup(t, true))?.kept ?? [] }
  }

  /** what a task's worktree and branch hold that its base lacks, in words ("~/x (uncommitted changes)"); none: nothing is lost */
  async holds(t: TaskRec): Promise<string[]> {
    const p = this.places.space(t.project)
    if (!p) return []
    const on = t.base ?? p.base
    return this.wt.holds({ repo: p.path, wt: t.worktree, branch: t.branch, base: on, squashes: await this.squashes(t, p.path, on) })
  }

  /**
   * Pause a working task: its agent is interrupted mid-work (as Esc does; it stays alive) and the task is To do, as
   * with shepherdr todo, until something is written to it. Its work, worktree and chat stay.
   */
  async pause(id: string) {
    const t = this.req(id)
    if (this.statusOf(t) !== 'work') throw new Error(`${t.id} isn't working: only a working task is paused`)
    // To do first: the turn the interrupt ends is no question for you
    t.todo = true
    t.paused = this.agents.status(this.key(t)) === 'working' ? 'sent' : 'idle'
    clearTimeout(this.later.get(t.id))
    await this.agents.interrupt(this.key(t))
    this.settle(t)
    return t
  }

  private req(id: string) {
    const t = this.task(id)
    if (!t) throw new Error(`No task ${id}`)
    return t
  }

  /* ---------- merges, pull requests and GitHub's checks: merge.ts ---------- */

  /**
   * A task's way into its base — its pull request on GitHub, the checks on that pull request, its turn in its repo's
   * line, the space's merge train, main going red on GitHub — lives in merge.ts (MergeRunner), which the constructor
   * makes with what it reads of the engine (MergeHost). These are the ways in: the rest of the engine, the commands
   * (source.ts, cli.ts) and the timers keep calling the same names they always did.
   */

  /** shepherdr merge: rebase the task's branch on main, squash-merge it and mark it merged */
  merge(id: string, opts: { self?: boolean; resumed?: true } = {}): Promise<{ ok: boolean; error?: string; note?: string }> {
    return this.runner.merge(id, opts)
  }

  /** shepherdr pr: push the branch and open its pull request, or bring the open one up to the branch */
  openPr(id: string): Promise<{ ok: boolean; text: string }> {
    return this.runner.openPr(id)
  }

  /** shepherdr checks: wait for GitHub's checks on the task's pull request, at the commit this machine has */
  checks(id: string, waitMs?: number, onStep?: (words: string) => void): Promise<{ ok: boolean; text: string }> {
    return this.runner.checks(id, waitMs, onStep)
  }

  /** news on done tasks' pull requests (a failed check, a review, a comment) told to their agents */
  watchPrs() {
    return this.runner.watchPrs()
  }

  /** GitHub's checks on main after merges: once a run there fails, its coordinator hears it once */
  watchMains() {
    return this.runner.watchMains()
  }

  /** Shepherdr stops: the merges on their way finish first, at most their deadline */
  drain() {
    return this.runner.drain()
  }

  /** a merge commit's words: the task and its title, what its agent said it did, its facts, then the lines after */
  private mergeMessage(t: TaskRec, ...after: (string | undefined)[]) {
    return this.runner.mergeMessage(t, ...after)
  }

  /** shepherdr line hold: `p`'s merge line is kept from starting its next turn for `ms` (merge.ts hold) */
  lineHold(p: Space, who: { by: string; why: string }, ms: number, waitMs = Math.min(this.gateTimeout, LINE_HOLD_WAIT_MAX), gone?: AbortSignal) {
    return this.runner.hold(p, who, ms, waitMs, gone)
  }

  /** shepherdr line release: the hold on `p`'s line ends now */
  lineRelease(p: Space, by: string) {
    return this.runner.release(p, by)
  }

  /** shepherdr line: `p`'s merge line, as it stands */
  line(p: Space) {
    return this.runner.line(p)
  }

  /** a task's merge gate command, its own --set first, then its space's; nothing while it is off */
  private gateOf(t: TaskRec, space?: string) {
    return this.runner.gateOf(t, space)
  }

  /** a GitHub remote gh can't use (not logged in): main is pushed as it is here, and the note says how that went */
  private pushBase(p: Space, base: string, note?: string) {
    return this.runner.pushBase(p, base, note)
  }

  /** a ready task's next step into main (Merging), or none: Ready again, or back at work */
  private land(t: TaskRec, step?: Landing['step'], due?: number, more?: Partial<Landing>) {
    return this.runner.land(t, step, due, more)
  }

  /** a task merged: its record, its row, its agent's news, and its place put away once the agent's turn ends */
  private markMerged(t: TaskRec, note?: string) {
    return this.runner.markMerged(t, note)
  }

  /** the project's GitHub repo when gh is logged in to it; null: the task merges here */
  private hub(p: Space) {
    return this.runner.hub(p)
  }

  /**
   * --pr: the GitHub remote of a project, or a clear refusal before a task is added or changed. gh's --repo (R(g))
   * scopes the number to this project's own repository, so a PR from another repo is never found here.
   */
  private async hubFor(project: string) {
    const p = this.places.byName(project) ?? this.places.byKey(project) ?? this.places.space(project)
    if (!p) throw new Error(`No project called ${project}`)
    const g = await this.hub(p)
    if (!g) throw new Error(`${p.name} has no GitHub remote, or gh isn't logged in to it: --pr needs a GitHub pull request.`)
    return { p, g }
  }

  /** live tasks with the repo each works in, so a number in another repo cannot claim another task's pull request */
  private async prOwners() {
    const repos = new Map<string, Promise<string | undefined>>()
    return Promise.all(
      this.tasks
        .filter((t) => !t.merged && !t.closed && !t.doneAt)
        .map(async (t) => {
          if (!repos.has(t.project)) {
            // a task whose project is gone has no path: githubs fails here and the catch leaves its repo unknown
            const path = this.places.space(t.project)?.path ?? ''
            repos.set(
              t.project,
              G.githubs(path)
                .then((gs) => gs[0]?.repo)
                .catch(() => undefined),
            )
          }
          return { ...t, repo: (await repos.get(t.project)) ?? t.pr?.repo }
        }),
    )
  }

  /** resolve a pull request for a new task, before it is added and before any worktree or push */
  async prToTake(project: string, number: string, base?: string) {
    const { p, g } = await this.hubFor(project)
    return resolveTakenPr({ g, cwd: p.path, number, base: base ?? p.base ?? 'main', tasks: await this.prOwners() })
  }

  /**
   * Take or release a pull request on a task that is already there (task start and ready). An empty --pr lets go of a
   * taken pull request, so the task opens its own again. A different pull request drops what the old one's news said.
   */
  async takePr(id: string, number: string) {
    const t = this.req(id)
    const p = this.proj(t)
    if (!number.trim()) {
      if (t.pr?.taken) {
        t.pr = undefined
        t.watch = undefined
        this.saveNow()
      }
      return t.pr
    }
    const { g } = await this.hubFor(p.name)
    const taken = await resolveTakenPr({ g, cwd: p.path, number, base: t.base ?? p.base ?? 'main', tasks: await this.prOwners(), self: t.id })
    // switching from a pull request the task already has would leave it open with nothing to own it. One already closed
    // or gone on GitHub has no owner to lose: drop its record and carry on.
    if (t.pr && t.pr.number !== taken.number) {
      const old = await G.viewPr(g, p.path, t.pr.number)
      if (old && old.state !== 'CLOSED')
        throw new Error(
          `${t.id} already has open pull request #${old.number} (${t.pr.url}): close or merge it on GitHub before taking #${taken.number}${t.pr.taken ? `, or let it go with shepherdr ready --pr ""` : ''}.`,
        )
      t.pr = undefined
      t.watch = undefined
    }
    // a branch that does not hold the pull request's latest commit cannot be pushed to its head without force.
    // An empty worktree still at the base is clean and has no work to lose: start it from the pull request's tip.
    if (t.worktree && existsSync(t.worktree)) {
      const holds = await G.git(t.worktree, 'merge-base', '--is-ancestor', taken.head, 'HEAD')
      if (!holds.ok) {
        // never hard-reset a worktree that is on another branch: the agent may have switched to someone else's work
        const wrong = await this.runner.branchGuard(t)
        if (wrong) throw new Error(wrong)
        const ahead = t.base ? await G.aheadCount(t.worktree, t.base) : 0
        const from = ahead === 0 && !(await G.dirty(t.worktree)) ? await this.prStart({ ...t, pr: takenPrRecord(taken) }, p) : undefined
        if (from) await G.git(t.worktree, 'reset', '--hard', from)
        else
          throw new Error(
            `Your branch does not hold pull request #${taken.number}'s latest commit (${taken.head.slice(0, 7)}): merge it in first (git fetch origin ${taken.branch}, then git merge FETCH_HEAD), then take it again.`,
          )
      }
    }
    if (t.pr?.number !== taken.number) t.watch = undefined
    t.pr = takenPrRecord(taken)
    this.saveNow()
    return t.pr
  }

  /**
   * A taken pull request's branch is where the worktree starts and where pushes go. Fetch it into the repo first:
   * herdr creates the worktree from that commit, still on the task's own branch, so ready's push is a fast-forward.
   */
  private async prStart(t: TaskRec, p: Space): Promise<string | undefined> {
    if (!t.pr?.taken || !t.pr.branch) return undefined
    const branch = t.pr.branch
    const ref = `refs/remotes/origin/${branch}`
    const fetched = await G.git(p.path, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:${ref}`)
    if (!fetched.ok) throw new Error(`Could not fetch pull request #${t.pr.number}'s branch ${branch}: ${fetched.err || fetched.out || 'git fetch failed'}`)
    const at = await G.git(p.path, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)
    // a ref git cannot resolve (a branch that moved while it was fetched) falls back to the commit GitHub reported
    return at.ok ? at.out : t.pr.headRefOid!
  }

  /** its pull request as GitHub has it now: the one recorded, else the branch's own */
  private prOf(t: TaskRec, g: G.GitHub, cwd: string) {
    return this.runner.prOf(t, g, cwd)
  }

  /** its pull request's body rewritten with its report, and made ready for review */
  private readyForReview(t: TaskRec, hub?: G.GitHub) {
    return this.runner.readyForReview(t, hub)
  }

  /** main here brought up to GitHub's, then the task marked merged */
  private mergedOnGitHub(t: TaskRec, p: Space, note: string, fetchMs?: number) {
    return this.runner.mergedOnGitHub(t, p, note, fetchMs)
  }

  /** how long a merge gate may run: GATE_TIMEOUT, shorter in a test */
  gateTimeout = GATE_TIMEOUT
  /** how long a pre-flight (merge.preflight) may run: PREFLIGHT_TIMEOUT, shorter in a test */
  preflightTimeout = PREFLIGHT_TIMEOUT
  /** the most pre-flight runs a merge train's turn may make: PREFLIGHT_TRAIN_RUNS, fewer in a test */
  preflightRuns = PREFLIGHT_TRAIN_RUNS
  /** the pre-flight runs going on now, by task: dropped with their task (dropTaskGate), their logs never pruned */
  private preRuns = new Map<string, Set<GateRun>>()

  /**
   * A space's merge gate (Settings → How tasks work → Merge gate, a command of its own): run in the task's worktree
   * after its rebase and before it goes into `t.base`, the merge made here or through its pull request alike. Exit 0
   * lets it in, with the last line it printed, on the commit it ran on (`at`, the base as it then was); anything else
   * (or GATE_TIMEOUT) refuses the merge with the end of its output, and the base is untouched. Merges into one repo go
   * one at a time (merge), so the others wait while it runs; the base moved meanwhile anyway (a commit on GitHub, say),
   * the branch is rebased on it and the gate runs again, at most GATE_ROUNDS times. `on` is the ref it lands on — main
   * here, `origin/<base>` for a merge through a pull request — and `refresh` fetches that ref before each read, since
   * GitHub's main moves where this machine can only see it through a fetch. The branch is on the base before each run,
   * not only after: a base that moved since the caller put it there (or while the gate ran) is rebased under it, so what
   * the gate checks is always what will land.
   */
  private async gate(
    t: TaskRec,
    repo: string,
    space: string,
    wt: string,
    on = `refs/heads/${t.base}`,
    refresh?: () => Promise<void>,
  ): Promise<{ ok: true; line?: string; at?: string } | { ok: false; error: string; stopped?: true }> {
    const cmd = this.gateOf(t, space)
    if (!cmd) return { ok: true }
    const tip = async () => (await G.git(repo, 'rev-parse', '--verify', '--quiet', on)).out
    let at = ''
    /** the branch on the base as it is now: the error that stopped it, or nothing when it is */
    const onto = async () => {
      // nothing to bring it onto when the base can't be read (a link to another machine that is down, say): the run
      // itself says what is wrong, as it always did
      if (!at) return
      if ((await G.git(wt, 'merge-base', '--is-ancestor', at, 'HEAD')).ok) return
      if (!(await G.rebase(wt, on)).ok) {
        this.land(t, 'rebase')
        return `Conflict with ${t.base}, which moved while the merge gate ran: rebase ${t.branch} on ${t.base} by hand, commit, then run shepherdr merge ${t.id} again.`
      }
      return
    }
    for (let round = 1; round <= GATE_ROUNDS; round++) {
      if (refresh) await refresh()
      at = await tip()
      const behind = await onto()
      if (behind) return { ok: false, error: behind }
      const head = (await G.git(wt, 'rev-parse', 'HEAD')).out
      this.land(t, 'gate')
      const ran = await this.runGate(t, cmd, wt, head, at, { space })
      if (ran.code === GATE_GONE) {
        this.gateLedger.record(ran.run, 'stopped', ran)
        return { ok: false, error: `${t.id}'s merge gate (${cmd}) was stopped before it ended (a restart, or a kill): nothing was merged. Run shepherdr merge ${t.id} again.`, stopped: true }
      }
      const r = { ok: ran.code === 0, code: ran.code, out: ran.out, err: '' }
      if (!r.ok) {
        this.gateLedger.record(ran.run, 'refused', ran)
        const said = r.out.trim().split('\n').slice(-20).join('\n').slice(-2000)
        // its row says it until the next merge: the last line the gate printed
        const last =
          r.out
            .split('\n')
            .filter((l) => l.trim())
            .at(-1)
            ?.trim() ?? (r.code === 124 ? 'it ran out of time' : `exit ${r.code}`)
        t.mergeStop = `Refused by the gate: ${last}`
        const limit = this.gateTimeout < 60_000 ? `${Math.round(this.gateTimeout / 1000)} s` : `${Math.round(this.gateTimeout / 60_000)} min`
        const why = r.code === 124 ? `didn't finish in ${limit}` : `failed (exit ${r.code})`
        const kept = ran.run.log && fs.existsSync(ran.run.log) ? `\nIts full log is kept at ${ran.run.log}` : ''
        return { ok: false, error: `${t.id}'s merge gate (${cmd}) ${why}: nothing was merged, and ${t.base} is as it was.${said ? ` Its output ends:\n${said}` : ''}${kept}\n${GATE_AGAIN}` }
      }
      if (refresh) await refresh()
      const now = await tip()
      this.gateLedger.record(ran.run, now === at ? 'passed' : 'moved', ran)
      if (now === at)
        return {
          ok: true,
          line: r.out
            .split('\n')
            .filter((l) => l.trim())
            .at(-1)
            ?.trim(),
          at,
        }
      // the base moved while it ran: on top of it again, and the gate once more
      at = now
      const moved = await onto()
      if (moved) return { ok: false, error: moved }
    }
    return { ok: false, error: `${t.base} kept moving while ${t.id}'s merge gate ran (${GATE_ROUNDS} times): nothing was merged. Run shepherdr merge ${t.id} again.` }
  }

  /** the gate run of `t`'s merge that is going on, or done with its exit file there: the one a restart found (resumeMerges keeps
   *  only such a run). A turn of a Shepherdr that has been up has none: runGate clears the record when its run ends */
  private foundRun(t: TaskRec): GateRun | undefined {
    const g = t.gateRun
    return g && (fs.existsSync(g.exit) || alive(g.pid)) ? g : undefined
  }

  /** the run a restart found cannot go on (what it gated is no longer what the merge would gate): it is ended, its line in the
   *  ledger says stopped, and the log says why; the turn then goes on as it would have without it */
  private endFound(t: TaskRec, run: GateRun, line: string) {
    trainLog(line)
    this.dropRun(run)
    t.gateRun = undefined
    this.saveNow()
  }

  /** a train's gate run a restart found cannot go on: ended (`endFound`), the reason in the log, the turn on as without it */
  private loseTrainRun(t: TaskRec, run: GateRun, reason: string) {
    this.endFound(
      t,
      run,
      `${t.id}'s merge train: its gate run, which a restart found (${run.members?.join(', ') ?? 'its cars are not recorded'}), cannot go on: ${reason}. It is ended, and the turn goes on as without it`,
    )
  }

  /**
   * Before mergeNow writes anything in the head's worktree (its checkout of the branch): a train's gate run a restart found
   * runs in that worktree, detached at the cars' stack, and a run vouches only for a tree its worktree held for the whole
   * run. Checking the branch out under it would take the other cars' files from a gate that still reads them, and its exit
   * code could then let the stack land. So the run is taken up only when the worktree is still exactly as the run left it
   * (detached at its commit, clean, the base where it gated): then it is waited for, untouched, until it ends, and train()
   * reads its end from its exit file; otherwise it is ended first, with the reason in the log, and the branch comes back after.
   * A lone merge's run is on the branch, where what mergeNow writes is a commit and a run at another commit is ended (runGate).
   * A run an older Shepherdr started names no cars: it is a train's when its worktree is detached.
   */
  async settleFound(t: TaskRec, p: Space, wt: string): Promise<void> {
    const g = this.foundRun(t)
    if (!g) return
    const branch = (await G.git(wt, 'branch', '--show-current')).out
    if (!g.members?.length && branch) return
    const head = (await G.git(wt, 'rev-parse', 'HEAD')).out
    const main = (await G.git(p.path, 'rev-parse', '--verify', '--quiet', `refs/heads/${t.base}`)).out
    const why = branch
      ? `its worktree is back on ${branch}, not at the stack the run gated`
      : head !== g.head
        ? `its worktree is at ${head.slice(0, 7)}, not at the stack the run gated (${g.head.slice(0, 7)})`
        : (await G.dirty(wt))
          ? 'its worktree has changes the run did not make'
          : g.tip !== main
            ? `${t.base} moved since the run began: it gated on ${g.tip.slice(0, 7)}, ${t.base} is at ${main.slice(0, 7)}`
            : undefined
    if (why) {
      this.loseTrainRun(t, g, why)
      return
    }
    trainLog(`${t.id}'s merge train: its gate run, which a restart found (${g.members?.join(', ') ?? 'its cars are not recorded'}), is waited for: nothing touches its worktree until it ends`)
    this.land(t, 'gate', undefined, { cars: g.members?.length })
    const ran = await waitGate(g, this.gateTimeout)
    // killed at its limit: the code the command's own limit leaves, for the take-up to read
    if (ran.code === 124 && !fs.existsSync(g.exit)) fs.writeFileSync(g.exit, '124\n')
  }

  /**
   * One run of the gate in `wt` at `head`, on the base at `at`: this very commit's run on the base as it is, still going
   * (or done) since Shepherdr restarted, when there is one, not a second beside it; else a new one, detached (startGate).
   */
  private async runGate(t: TaskRec, cmd: string, wt: string, head: string, at: string, who: GateWho): Promise<{ code: number; out: string; run: GateRun }> {
    const env = { SHEPHERDR_TASK: t.id, SHEPHERDR_BASE: t.base! }
    if (BOX) {
      // a worker machine runs it over its own link, as every command there: it ends with Shepherdr as before. Its words
      // are kept here like any run's
      const started = Date.now()
      const r = await G.sh(['/bin/sh', '-c', cmd], wt, { timeoutMs: this.gateTimeout, env })
      const out = [r.out, r.err].filter(Boolean).join('\n')
      const log = this.gateLedger.keepOutput(gateName(who.space, t.id, started, randomUUID().slice(0, 8)), out)
      return { code: r.code, out, run: { pid: 0, log, exit: '', at: started, head, tip: at, task: t.id, ...who } }
    }
    const g = t.gateRun
    const run = g && g.head === head && g.tip === at && this.foundRun(t) ? g : startGate(cmd, wt, env, join(this.dir, 'gates'), t.id, { head, tip: at, ...who }, this.gateTimeout)
    // an earlier run this one does not pick up is unwanted: it is stopped, and its files (including a late exit) go
    if (g && g !== run) this.dropRun(g)
    t.gateRun = run
    this.saveNow()
    const ran = await waitGate(run, this.gateTimeout)
    t.gateRun = undefined
    this.saveNow()
    forgetGate(run)
    return { ...ran, run }
  }

  /**
   * The pre-flight at the door of the line (merge.preflight, MergeRunner.preflighting): the space's cheap command, run once
   * in `t`'s worktree on its branch as it is, with the environment a gate gets and SHEPHERDR_PREFLIGHT=1, under a limit of
   * its own (preflightTimeout). It is never under the line's one-at-a-time rule and lets nothing in: a pass is nothing, a
   * failure (a timeout is one) is the refusal the merge answers with, and the run is kept (log, ledger line) like a gate's.
   */
  private async preflight(t: TaskRec, repo: string, space: string, wt: string): Promise<{ ok: false; error: string } | undefined> {
    const cmd = this.runner.preflightOf(t, space)
    if (!cmd) return undefined
    const at = (await G.git(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${t.base}`)).out
    const head = (await G.git(wt, 'rev-parse', 'HEAD')).out
    const ran = await this.runPreflight(t, cmd, wt, head, at, { space })
    if (ran.code === GATE_GONE) {
      this.gateLedger.record(ran.run, 'stopped', ran)
      return {
        ok: false,
        error: `${t.id}'s merge pre-flight (${cmd}) was stopped before it ended (a restart, or a kill): nothing was merged, and ${t.id} keeps no place in line. Run shepherdr merge ${t.id} again.`,
      }
    }
    if (ran.code === 0) {
      this.gateLedger.record(ran.run, 'passed', ran)
      return undefined
    }
    this.gateLedger.record(ran.run, 'refused', ran)
    const said = ran.out.trim().split('\n').slice(-20).join('\n').slice(-2000)
    // its row says it until the next merge: the last line the pre-flight printed
    const last =
      ran.out
        .split('\n')
        .filter((l) => l.trim())
        .at(-1)
        ?.trim() ?? (ran.code === 124 ? 'it ran out of time' : `exit ${ran.code}`)
    t.mergeStop = `Refused by the pre-flight: ${last}`
    const limit = this.preflightTimeout < 60_000 ? `${Math.round(this.preflightTimeout / 1000)} s` : `${Math.round(this.preflightTimeout / 60_000)} min`
    const why = ran.code === 124 ? `didn't finish in ${limit}` : `failed (exit ${ran.code})`
    const kept = ran.run.log && fs.existsSync(ran.run.log) ? `\nIts full log is kept at ${ran.run.log}` : ''
    return {
      ok: false,
      error: `${t.id}'s merge pre-flight (${cmd}) ${why}: nothing was merged, and ${t.id} keeps no place in the merge line.${said ? ` Its output ends:\n${said}` : ''}${kept}\n${PREFLIGHT_AGAIN}`,
    }
  }

  /**
   * One run of the pre-flight in `wt` at `head`, on the base at `at`: detached like a gate (own session, its words and exit
   * code in files of their own, its whole process group killed at the limit), but never kept for a restart to find: a run a
   * restart cut short is simply run again, and the next start's sweep (sweepGates) ends the orphan. `who.members` names the
   * cars of a train's stack it looks at.
   */
  private async runPreflight(t: TaskRec, cmd: string, wt: string, head: string, at: string, who: GateWho): Promise<{ code: number; out: string; run: GateRun }> {
    const env = { SHEPHERDR_TASK: t.id, SHEPHERDR_BASE: t.base!, SHEPHERDR_PREFLIGHT: '1' }
    const kind = { ...who, kind: 'preflight' as const }
    if (BOX) {
      // a worker machine runs it over its own link, as it runs a gate; its words are kept here like any run's
      const started = Date.now()
      const r = await G.sh(['/bin/sh', '-c', cmd], wt, { timeoutMs: this.preflightTimeout, env })
      const out = [r.out, r.err].filter(Boolean).join('\n')
      const log = this.gateLedger.keepOutput(gateName(who.space, t.id, started, randomUUID().slice(0, 8), 'preflight'), out)
      return { code: r.code, out, run: { pid: 0, log, exit: '', at: started, head, tip: at, task: t.id, ...kind } }
    }
    const run = startGate(cmd, wt, env, join(this.dir, 'gates'), t.id, { head, tip: at, ...kind }, this.preflightTimeout)
    const going = this.preRuns.get(t.id) ?? new Set<GateRun>()
    going.add(run)
    this.preRuns.set(t.id, going)
    try {
      return { ...(await waitGate(run, this.preflightTimeout)), run }
    } finally {
      going.delete(run)
      if (!going.size) this.preRuns.delete(t.id)
      forgetGate(run)
    }
  }

  /**
   * The merges in line behind `t` in its repo (queued for a merge into its base, reported, with a branch), in line order:
   * those a train with `t` may take (riders), and every one of them with `why` set when it may not (another merge gate, marked
   * alone, its agent at work, a message it hasn't read). Its own turn decides what an agent still at work, or a message it
   * hasn't read, changes. A head left over from a refused train (bisect) sees only the rest of its group: the others in
   * line are not its to explain.
   */
  private trainLine(t: TaskRec, p: Space, cmd: string) {
    const inLine = this.tasks
      .filter((x) => x !== t && x.landing?.step === 'queue' && this.runner.landings.has(x.id) && !ended(x) && x.project === t.project && x.base === t.base && !!x.worktree && !!x.branch)
      .filter((x) => !t.bisect || x.bisect?.id === t.bisect.id)
      .sort((a, b) => a.landing!.at - b.landing!.at)
      .map((x) => ({ t: x, why: this.trainBlock(x, p, cmd, t) }))
    return { riders: inLine.filter((e) => !e.why).map((e) => e.t), inLine }
  }

  /** why a merge in line can't ride a train of gate `cmd` headed by `head` (its gate, its mark, its agent, a message it hasn't read), or nothing */
  private trainBlock(x: TaskRec, p: Space, cmd: string, head: TaskRec): string | undefined {
    if (this.gateOf(x, p.name) !== cmd) return `${x.id} has a different merge gate`
    if (x.alone) return `${x.id} is marked alone (its turn after a refused train)`
    const held = rideBlock(head.bisect, x.bisect)
    if (held === 'group') return `${x.id} is held with the rest of a refused train (it goes in with them, or alone)`
    if (held === 'half') return `${x.id} is in the other half of the refused train`
    if (this.agents.status(this.key(x)) === 'working') return `${x.id}'s agent is working`
    if (this.chats.unseen(this.key(x)).length) return `${x.id} has a message it hasn't read`
    return undefined
  }

  /** how many merges a space's train takes at most (merge.train): 1 while it is off */
  private trainSize(space: string) {
    const n = Number(this.settings.get('merge.train', space).trim())
    return Number.isInteger(n) && n >= 2 ? Math.min(n, TRAIN_MAX) : 1
  }

  /**
   * A merge train (merge.train): with a merge gate and others in line behind `t` in its repo, the first of them, in line
   * order, go in with it on one gate run. Their changes are stacked on main as the squash commits they would each be
   * (built by git, no checkout touched), the gate runs once in t's worktree at the top of the stack, its branch as it was
   * after, and on exit 0 each goes in as its own commit carrying the gate's line. One that doesn't stack cleanly on those
   * before it, or adds nothing to them, stays in line for its own turn. Main moving meanwhile leaves them all in line and
   * t goes on alone (nothing returned): one at a time, as without a train.
   *
   * A refusal does not send everyone to a gate of their own: the fault is searched by halves (train-bisect.ts). The
   * refused members are marked as one group, suspect; the first half of them goes on a gate run of its own, in this very
   * turn, and the rest wait in line, unknown. A half that passes lands, and the half beside it is known to hold the
   * fault (or an interaction): it is split before its gate, never gated whole again. A half that is refused is halved
   * the same way, down to `t` alone, which goes on to its own gate (nothing returned): the task whose change fails is
   * the one told, with the gate's lines. Whoever is left unknown goes in together on a run of its own, so members that
   * are fine still travel together. Every landing is of a stack that a gate run passed whole.
   */
  private async train(t: TaskRec, p: Space, wt: string): Promise<{ ok: boolean; error?: string; note?: string } | undefined> {
    const cmd = this.gateOf(t, p.name)
    const k = this.trainSize(p.name)
    if (k < 2 || !cmd || BOX) return undefined
    // a task a refused train left over by itself goes alone first (alone): it rides none until then, and heads none
    if (t.alone) {
      trainLog(`${t.id}'s merge goes alone (its turn alone after a refused train)`)
      return undefined
    }
    const { riders, inLine } = this.trainLine(t, p, cmd)
    // why each merge in line that does not ride is left out, in line order: the reason it had on the way in (its gate,
    // its mark, its agent), or the one stacking gave it (a conflict, nothing new, a full train); the head's too, when its
    // change does not stack on main
    const why = new Map<TaskRec, string>(inLine.flatMap((e) => (e.why ? [[e.t, e.why] as const] : [])))
    const leftOut = () => [t, ...inLine.map((e) => e.t)].flatMap((x) => (why.has(x) ? [why.get(x)!] : []))
    // The gate run a restart found for this merge (resumeMerges keeps it) is never thrown away by the turn that goes on from
    // it: a lone merge's run (its commit is the branch's own) is taken up by the head alone, with nothing stacked over it; a
    // train's run (its record names the members) by the train of exactly those members. Only a run that can no longer be
    // taken up is ended, with its why. A run an older Shepherdr started names no task and no members: kept when it is a lone
    // merge's, and otherwise left to the rules that were (a train forms, runGate decides).
    const found = this.foundRun(t)
    if (found && !found.members?.length) {
      const head = (await G.git(wt, 'rev-parse', 'HEAD')).out
      const main = (await G.git(p.path, 'rev-parse', '--verify', '--quiet', `refs/heads/${t.base}`)).out
      if (found.head === head && found.tip === main) {
        if (inLine.length)
          trainLog(
            `${t.id}'s merge goes alone: its gate run, which a restart found, goes on; ${inLine.map((e) => e.t.id).join(', ')} wait${inLine.length > 1 ? '' : 's'} for ${inLine.length > 1 ? 'their turns' : 'its turn'}`,
          )
        return undefined
      }
      if (found.task) {
        const because =
          found.tip !== main
            ? `${t.base} moved while Shepherdr was down: the run gated on ${found.tip.slice(0, 7)}, ${t.base} is at ${main.slice(0, 7)}`
            : `its branch is no longer the commit the run gated`
        this.endFound(t, found, `${t.id}'s merge gate run, which a restart found, cannot go on (${because}): it is ended, and the merge goes on as without it`)
      }
    }
    let resume = found?.members?.length ? found : undefined
    /** the run a restart found cannot go on: `stack` is who still stacks, `main` the base now (when it is known) */
    const lose = (stack: TaskRec[], main?: string) => {
      const run = resume!
      resume = undefined
      const missing = run.members!.filter((id) => !stack.some((x) => x.id === id))
      const reason =
        main && run.tip !== main
          ? `${t.base} moved since the run began: it gated on ${run.tip.slice(0, 7)}, ${t.base} is at ${main.slice(0, 7)}`
          : missing.length
            ? missing.map((id) => [...why].find(([x]) => x.id === id)?.[1] ?? `${id} is no longer in line`).join('; ')
            : `the stack is not the one the run gated (a car's change differs)`
      this.loseTrainRun(t, run, reason)
    }
    if (!riders.length) {
      if (resume) lose([t])
      // nothing else in line: a quiet turn, nothing to explain; someone in line who can't ride is said here
      if (inLine.length) trainLog(`${t.id}'s merge goes alone: ${leftOut().join('; ')}`)
      else if (t.bisect) trainLog(`${t.id}'s merge goes alone (its turn alone after a refused train: nobody else of its group waits in line)`)
      return undefined
    }
    const at = (await G.git(p.path, 'rev-parse', '--verify', '--quiet', `refs/heads/${t.base}`)).out
    // made the same way each time (main's tip's date): after a restart, the same stack finds its gate's run again
    const date = (await G.git(p.path, 'log', '-1', '--format=%cI', at)).out
    /** `x`'s change stacked on `top`, as the squash commit it would go in as (built by git, no checkout touched): its tree and
     *  commit, or why it does not stack. `before` names what it stacks on, for the reason */
    const stackOn = async (top: string, x: TaskRec, before: string): Promise<{ tree: string; commit: string } | string> => {
      const merged = await G.git(p.path, 'merge-tree', '--write-tree', '--no-messages', '--name-only', top, x.branch!)
      const tree = merged.out.split('\n')[0]
      if (!merged.ok) {
        const files = G.conflictedPaths(merged.out)
        return `${x.id} conflicts with ${before}${files.length ? ` (${pathList(files)})` : ''}`
      }
      if (tree === (await G.git(p.path, 'rev-parse', `${top}^{tree}`)).out) return `${x.id} adds nothing to ${before}`
      const c = await G.sh(['git', 'commit-tree', tree, '-p', top, '-m', `${x.id}: ${x.title}`], p.path, { env: { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } })
      return { tree, commit: c.out }
    }
    /** the head's change stacked on main, and each of `pool` (in line order) on those before it, as many as the train takes */
    const stackUp = async (pool: TaskRec[]) => {
      const out: { t: TaskRec; tree: string; commit: string }[] = []
      let top = at
      for (const [i, x] of [t, ...pool].entries()) {
        if (out.length === k) {
          for (const r of pool.slice(i - 1)) why.set(r, `${r.id} waits (the train is full at ${k})`)
          break
        }
        if (x !== t) {
          await G.commitAll(x.worktree!, `${x.id}: ${x.title}`)
          // a rider's commit goes into the base too: it must be one a round was recorded on, as the head's is (mergeNow)
          const unreviewed = await this.reviewGate(x)
          if (unreviewed) {
            why.set(x, unreviewed)
            continue
          }
        }
        // the head stacks on main, every other on those before it
        const on = await stackOn(top, x, i ? 'those before it' : 'main')
        if (typeof on === 'string') {
          why.set(x, on)
          continue
        }
        out.push({ t: x, ...on })
        top = on.commit
      }
      return out
    }
    // a train's run that was found takes exactly the cars it gated (a group marked by a refused train has its own: its
    // marks hold the halves), the merges that joined the line after it began wait for the turn after it
    const only = resume && !t.bisect ? new Set(resume.members) : undefined
    const before = new Map(why)
    let stacked = await stackUp(only ? riders.filter((r) => only.has(r.id)) : riders)
    // what the run gated, found again: the same cars on the same base give the same commit
    if (resume) {
      const first = halves(stacked, !!t.bisect?.suspect).go
      if (at === resume.tip && first.at(-1)?.commit === resume.head && first.map((c) => c.t.id).join() === resume.members?.join()) {
        for (const r of riders) if (!stacked.some((c) => c.t === r) && !why.has(r)) why.set(r, `${r.id} waits (its turn comes after the train whose gate run a restart found)`)
      } else {
        lose(
          stacked.map((c) => c.t),
          at,
        )
        // the turn goes on as without it: everyone in line may ride
        if (only) {
          why.clear()
          for (const [x, reason] of before) why.set(x, reason)
          stacked = await stackUp(riders)
        }
      }
    }
    if (stacked.length < 2 || stacked[0].t !== t) {
      trainLog(`${t.id}'s merge goes alone: ${leftOut().join('; ')}`)
      return undefined
    }
    const ids = (xs: { t: TaskRec }[]) => xs.map((c) => c.t.id)
    // the cars this round is about: all that stacked, then the half that was refused, and so on down
    let cur = stacked
    // a fresh train (an unmarked head: a group being searched by halves is that search's) is first looked at by the
    // pre-flight, so a car with a fault a cheap check finds goes to its own gate instead of making the gate refuse the train
    const pre = t.bisect || resume ? undefined : this.runner.preflightOf(t, p.name)
    if (pre) {
      const cars = await this.preflightTrain(t, p, wt, pre, stacked, at, why, async (xs) => {
        const out: typeof stacked = []
        let on = at
        for (const [i, x] of xs.entries()) {
          const s = await stackOn(on, x, i ? 'those before it' : 'main')
          if (typeof s === 'string') why.set(x, s)
          else {
            out.push({ t: x, ...s })
            on = s.commit
          }
        }
        return out
      })
      if (!cars) {
        trainLog(`${t.id}'s merge goes alone: ${leftOut().join('; ')}`)
        return undefined
      }
      cur = cars
    }
    // a group refused together is never gated whole again: its first half goes
    let suspect = !!t.bisect?.suspect
    let group = t.bisect?.id
    for (let round = 0; ; round++) {
      const { go, rest } = halves(cur, suspect)
      const names = ids(go)
      // the cars of this run ride with it, those it leaves out wait in line as plain
      for (const c of cur.slice(1)) c.t.landing = { ...c.t.landing!, train: go.includes(c) ? t.id : undefined }
      this.saveNow()
      cur.slice(1).forEach((c) => this.settle(c.t))
      if (go.length < 2) {
        // t is all that is left of the half: its own gate runs next (mergeNow); the one beside it goes alone after it
        for (const c of rest) {
          c.t.bisect = undefined
          c.t.alone = true
        }
        this.saveNow()
        trainLog(`${t.id}'s merge goes alone: the first half of ${ids(cur).join(', ')} is ${t.id}${rest.length ? `; ${ids(rest).join(', ')} ${rest.length > 1 ? 'go' : 'goes'} alone after it` : ''}`)
        return undefined
      }
      const tip = go[go.length - 1].commit
      const ride = suspect ? `: the first half of ${ids(cur).join(', ')}, which a gate run refused together` : t.bisect && !round ? ` (the rest of a refused train, tried together)` : ''
      const goesOn = resume && !round ? '; its gate run, which a restart found, goes on' : ''
      trainLog(
        `${t.id}'s merge train: ${names.join(', ')} (one gate run on ${tip.slice(0, 7)}, main at ${at.slice(0, 7)})${ride}${goesOn}${!round && leftOut().length ? `. Left out: ${leftOut().join('; ')}` : ''}`,
      )
      // the gate, once, in t's worktree at the top of the stack; its branch is back as it was after
      let ran: { code: number; out: string; run: GateRun } | undefined
      if ((await G.git(wt, 'checkout', '--quiet', '--detach', tip)).ok) {
        this.land(t, 'gate', undefined, { cars: go.length })
        try {
          ran = await this.runGate(t, cmd, wt, tip, at, { space: p.name, members: names })
        } finally {
          await G.git(wt, 'checkout', '--quiet', t.branch!)
        }
      }
      // on main as the gate saw it: each its own commit, with the gate's line and who went in together
      const last = ran?.out
        .split('\n')
        .filter((l) => l.trim())
        .at(-1)
        ?.trim()
      const together = `Merge train: ${names.join(', ')} (one merge gate run)`
      const shas =
        ran?.code === 0
          ? await G.landStack(
              p.path,
              t.base!,
              at,
              go.map((c) => ({ tree: c.tree, message: this.mergeMessage(c.t, last, together) })),
            )
          : undefined
      // the run's line in the ledger, now that what became of it is known
      const end: GateEnd = !ran ? 'not-started' : ran.code === GATE_GONE ? 'stopped' : ran.code !== 0 ? 'refused' : shas ? 'passed' : 'moved'
      this.gateLedger.record(ran?.run ?? { log: '', at: Date.now(), head: tip, tip: at, task: t.id, space: p.name, members: names }, end, ran)
      if (shas) {
        go.forEach((c, i) => {
          c.t.squash = shas[i]
          c.t.bisect = undefined
        })
        trainLog(
          `${t.id}'s merge train went in: ${go.map((c, i) => `${c.t.id} ${shas[i].slice(0, 7)}`).join(', ')}${suspect && rest.length ? `. ${ids(rest).join(', ')} hold the fault the first half did not (or an interaction): they are split before their gate` : ''}`,
        )
        const note = await this.pushBase(p, t.base!, `it went in with ${names.slice(1).join(', ')} on one merge gate run`)
        for (const c of go.slice(1)) {
          c.t.train = t.id
          await this.markMerged(c.t, `it went in with ${t.id}'s merge train`)
        }
        return this.markMerged(t, note)
      }
      if (ran && ran.code !== 0 && ran.code !== GATE_GONE) {
        // refused: what this run took is the fault's half, and what it left out is unproven. Marked before the next gate
        // starts, so a restart finds the same halves again
        group ??= groupId(t.id, tip)
        for (const c of go) c.t.bisect = { id: group, suspect: true }
        for (const c of rest) c.t.bisect = { id: group }
        this.saveNow()
        const next = halves(go, true)
        const kept = ran.run.log && fs.existsSync(ran.run.log) ? `; log ${basename(ran.run.log)}` : ''
        trainLog(
          `${t.id}'s merge train refused (exit ${ran.code}${kept}): ${names.join(', ')} are searched by halves, ${ids(next.go).join(', ')} first and ${ids(next.rest).join(', ')} after${rest.length ? `; ${ids(rest).join(', ')} wait unproven` : ''}`,
        )
        cur = go
        suspect = true
        continue
      }
      // what ends it otherwise: then each merge in it goes its own way (the head alone, the riders in line as before)
      if (!ran) trainLog(`${t.id}'s merge train: its gate could not start (checkout of ${tip.slice(0, 7)} failed): ${t.id} goes alone`)
      else if (ran.code === GATE_GONE) trainLog(`${t.id}'s merge train stopped before its gate ended (a restart, or a kill): nothing went in`)
      else trainLog(`${t.id}'s merge train: main moved while its gate ran: ${t.id} goes alone`)
      for (const c of go.slice(1)) if (c.t.landing?.train === t.id) c.t.landing = { ...c.t.landing, train: undefined }
      this.saveNow()
      go.slice(1).forEach((c) => this.settle(c.t))
      return undefined
    }
  }

  /**
   * The pre-flight at a train's formation (merge.preflight, train): the stack of `cars` (head first, each car's `commit` the
   * stack up to it) is run once at its top, in `t`'s worktree detached there like the gate, its branch restored after. A
   * pass leaves the train as it is. A failure is searched by halves over the stack's prefixes (each probe is one pre-flight at
   * that prefix's commit; a prefix already run is not run again) for the first car whose prefix fails: that car is taken out
   * and marked `alone` (it goes to its own gate at its turn, which tells it), the cars after it are stacked again without it
   * (`restack`), and the top is tried again, until it passes, or fewer than two cars are left, or the head itself is the car
   * that fails: then the head goes alone (nothing returned). The runs of one turn are bounded by `preflightRuns`; when they
   * are spent the head goes alone too, whatever the stack's state, so a turn always ends in a gate run that decides. A
   * failure only the whole stack has is the last car's: its prefix is the first to fail. Nothing lands on a pre-flight's
   * word: the gate runs on exactly the stack that lands, and a car is marked only once its search ended.
   */
  private async preflightTrain(
    t: TaskRec,
    p: Space,
    wt: string,
    cmd: string,
    cars: { t: TaskRec; tree: string; commit: string }[],
    at: string,
    why: Map<TaskRec, string>,
    restack: (xs: TaskRec[]) => Promise<{ t: TaskRec; tree: string; commit: string }[]>,
  ): Promise<{ t: TaskRec; tree: string; commit: string }[] | undefined> {
    type Car = (typeof cars)[number]
    const ids = (xs: Car[]) => xs.map((c) => c.t.id)
    // every prefix's answer, by its commit: a prefix the search comes back to (the cars before a taken-out one stack the
    // same again) is not run twice
    const seen = new Map<string, { ok: boolean; code: number; log: string }>()
    let runs = 0
    const out: TaskRec[] = []
    /** no answer: the search ends here, and the head goes alone */
    const none = (why: string): 'none' => {
      trainLog(`${t.id}'s merge train: ${why}`)
      return 'none'
    }
    /** one probe: this prefix's pre-flight: passed, failed, or no answer (stopped, or the runs of this turn are spent) */
    const probe = async (stack: Car[], i: number): Promise<'pass' | 'fail' | 'none'> => {
      const commit = stack[i].commit
      const done = seen.get(commit)
      if (done) return done.ok ? 'pass' : 'fail'
      if (runs >= this.preflightRuns) return none(`the pre-flight's ${this.preflightRuns} runs for this turn are spent`)
      const detached = await G.git(wt, 'checkout', '--quiet', '--detach', commit)
      // coverage-exempt: git checks out a commit it just built in a clean worktree; no test can make it refuse
      if (!detached.ok) return none(`the pre-flight could not check out ${commit.slice(0, 7)}`)
      runs++
      const ran = await this.runPreflight(t, cmd, wt, commit, at, { space: p.name, members: ids(stack.slice(0, i + 1)) })
      if (ran.code === GATE_GONE) {
        this.gateLedger.record(ran.run, 'stopped', ran)
        return none('its pre-flight stopped before it ended (a restart, or a kill)')
      }
      const ok = ran.code === 0
      this.gateLedger.record(ran.run, ok ? 'passed' : 'refused', ran)
      seen.set(commit, { ok, code: ran.code, log: ran.run.log })
      return ok ? 'pass' : 'fail'
    }
    let cur = cars
    // the cars before this index passed already: their prefixes are the same commits after a car is taken out
    let known = 0
    let left: Car[] | undefined
    this.land(t, 'merge', undefined, { pre: true })
    try {
      for (;;) {
        if (cur.length < 2) break
        const top = await probe(cur, cur.length - 1)
        if (top === 'none') break
        if (top === 'pass') {
          left = cur
          break
        }
        // the first car whose prefix fails: the top's prefix is known to, the one before `lo` is known to pass
        let lo = Math.min(known, cur.length - 1)
        let hi = cur.length - 1
        let stuck = false
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          const r = await probe(cur, mid)
          if (r === 'none') {
            stuck = true
            break
          }
          if (r === 'fail') hi = mid
          else lo = mid + 1
        }
        if (stuck) break
        const bad = cur[lo]
        const said = seen.get(bad.commit)!
        const kept = said.log && fs.existsSync(said.log) ? `; log ${basename(said.log)}` : ''
        if (lo === 0) {
          trainLog(`${t.id}'s merge train: the pre-flight fails on ${t.id} itself at ${bad.commit.slice(0, 7)} (exit ${said.code}${kept}): ${t.id} goes alone, to its own gate`)
          break
        }
        trainLog(
          `${t.id}'s merge train: the pre-flight fails once ${bad.t.id} is stacked, at ${bad.commit.slice(0, 7)} (exit ${said.code}${kept}): ${bad.t.id} goes alone, to its own gate, and the rest are stacked again`,
        )
        why.set(bad.t, `${bad.t.id} fails the pre-flight (it goes alone, to its own gate)`)
        out.push(bad.t)
        known = lo
        cur = await restack(cur.filter((c) => c !== bad).map((c) => c.t))
      }
    } finally {
      // detached for the probes, the head's branch is back whatever ended them; a car is marked only now, once the search
      // that found it ended, so a pre-flight that did not finish leaves nobody marked
      await G.git(wt, 'checkout', '--quiet', t.branch!)
      if (t.landing?.pre) this.land(t, 'merge')
      for (const x of out) x.alone = true
      if (out.length) this.saveNow()
    }
    return left
  }

  /** what its agent must fix, written to it: it is at work again */
  private async sendBack(t: TaskRec, text: string) {
    const since = Date.now()
    await this.agents.send(this.key(t), text, { ensure: () => this.launch(t) }).catch(() => undefined)
    this.youWrote(this.key(t), { since })
  }

  /**
   * Put a finished task's place away: agent, space, worktree and branch, keeping whatever holds unsaved or unmerged
   * work (said in news, and in shepherdr status). Marked cleaned only once done, so one cut short (a restart) or put
   * off (something still runs in its space) is tried again.
   */
  private async cleanup(t: TaskRec, quiet = false) {
    const p = this.places.space(t.project)
    if (!p || this.cleaning.has(t.id)) return
    this.cleaning.add(t.id)
    try {
      const r = await this.putAway(t, p.path, p.base)
      if (r.busy) return r
      // nothing to keep: the folder and whatever still runs from it belong to a task that is being put away
      if (!r.kept.length) await this.clearTmp(t)
      const news = r.kept.length && JSON.stringify(r.kept) !== JSON.stringify(t.kept)
      t.kept = r.kept.length ? r.kept : undefined
      t.cleaned = true
      // a new keep, or a change in what is kept, starts a fresh clock: this one-time news is the first word about it,
      // so the weekly reminder (keptSweep) is a week away. An unchanged keep keeps the clock it already had.
      if (news) {
        t.keptAt = Date.now()
        t.keptNotifiedAt = t.keptAt
      }
      this.saveNow()
      if (news && !quiet)
        this.emit('news', t.project, `${t.id} ${t.closed ? 'is done, nothing to merge' : 'was merged'}; kept ${r.kept.join(', ')}`, 'done', { task: t.id, event: t.closed ? 'closed' : 'merged' })
      return r
    } finally {
      this.cleaning.delete(t.id)
    }
  }

  /** a merged task's branch is checked against its squash merge: the one recorded, else (merged before one was) the
   *  commits its subject names */
  private async putAway(t: TaskRec, repo: string, base: string) {
    const key = this.key(t)
    const on = t.base ?? base
    return this.wt.putAway({
      repo,
      wt: t.worktree,
      branch: t.branch,
      base: on,
      squashes: await this.squashes(t, repo, on),
      label: labelOf(t),
      agentPane: this.agents.info(key)?.pane_id,
      closeAgent: () => this.agents.finish(key),
    })
  }

  private async squashes(t: TaskRec, repo: string, on: string) {
    return !t.merged ? [] : t.squash ? [t.squash] : G.squashesOf(repo, on, t.id)
  }

  /**
   * An ended task whose agent still reads 'working' past the grace never ended its turn (a hung CLI, a turn that
   * never settles): the status handler and the sweep both used to skip it, so it pinned its pane, process tree and
   * worktree for ever. Interrupt once and, if it is still at work, end it, then put the task away as any other ended
   * one. A live task, one inside the grace, or one whose turn settles meanwhile keeps today's path.
   */
  private async endDoneWorking(t: TaskRec, quiet = false) {
    const key = this.key(t)
    if (!ended(t) || this.agents.status(key) !== 'working') return
    // a Done task whose agent took up a new turn since it finished — a human writing to it again — gets a fresh grace:
    // a launch or a message to its chat both move this on, persisted so a restart cannot cut off the new turn
    const since = Math.max(t.doneAt ?? t.updated, this.agents.record(key)?.started ?? 0, t.spokenAt ?? 0, this.wrote.get(t.id) ?? 0)
    if (Date.now() - since < DONE_WORKING_MS) return
    if (this.endingDone.has(key)) return // one force-close even if the sweep and a status event arrive together
    this.endingDone.add(key)
    try {
      // stopTurn interrupts and waits up to 15 s; a turn that will not settle throws, which is the stuck case
      await this.agents.stopTurn(key).catch(() => undefined)
      if (this.agents.status(key) === 'working') await this.agents.finish(key)
      await this.cleanup(t, quiet)
    } finally {
      this.endingDone.delete(key)
    }
  }

  /**
   * Leftovers of finished tasks, put away: at startup and every hour, so none pile up. Only tasks Shepherdr made and
   * merged or closed, never one whose agent is at work (or that you talk to again after its clean-up), and never what holds
   * unsaved or unmerged work. Nothing is touched while herdr does not answer.
   */
  async sweep(now = Date.now()) {
    const spaces = await this.wt.workspaces().catch(() => null)
    if (!spaces) return
    for (const t of this.tasks.filter(ended)) {
      const p = this.places.space(t.project)
      if (!p) continue
      const st = this.agents.status(this.key(t))
      if (st === 'working') {
        await this.endDoneWorking(t, true).catch(() => undefined)
        continue
      }
      if (t.cleaned && st !== 'gone') continue
      const left = !t.cleaned || (!!t.worktree && existsSync(t.worktree)) || (!!t.branch && (await G.branchExists(p.path, t.branch))) || !!(await this.wt.spaceOf(t.worktree, labelOf(t), spaces))
      if (left) await this.cleanup(t, true).catch(() => undefined)
    }
    await this.keptSweep(now)
    await this.wt.closeRepoSpaces()
  }

  /**
   * Work a Done task kept is named once a week, one line per space rather than one per task (cleanup's one-time news
   * was only the first word). With tasks.keptExpiry set, work kept that long is removed by the forced path: holds()
   * checked it before it was kept, and a task written to since then never expires. Both are reported in news.
   */
  private async keptSweep(now: number) {
    const bySpace = new Map<string, TaskRec[]>()
    for (const t of this.tasks) {
      if (!ended(t) || !t.kept?.length) continue
      // a keep from before these clocks existed counts from when the task ended; its first reminder is due at once
      t.keptAt ??= t.doneAt ?? t.updated
      t.keptNotifiedAt ??= t.keptAt
      const expiry = keptExpiryMs(this.settings.get('tasks.keptExpiry', this.nameOf(t)))
      const written = (t.spokenAt ?? 0) > t.keptAt
      if (!written && expiry !== null && now - t.keptAt >= expiry) {
        await this.expireKept(t, expiry)
        // one that could not go (agent working, herdr open, removal failed) still keeps work: name it below
        if (!t.kept?.length) continue
      }
      const list = bySpace.get(t.project) ?? []
      list.push(t)
      bySpace.set(t.project, list)
    }
    for (const [project, list] of bySpace) {
      if (!list.some((t) => now - (t.keptNotifiedAt ?? now) >= KEPT_REMIND_MS)) continue
      const words = list.map((t) => `${t.id} (${(t.kept ?? []).join(', ')})`).join('; ')
      const on = keptExpiryMs(this.settings.get('tasks.keptExpiry', this.nameOf(list[0]))) !== null
      const advice = on ? 'review it, remove it by hand once you are sure, or change tasks.keptExpiry' : 'set tasks.keptExpiry to remove it after a while, or remove it by hand once you are sure'
      this.emit('news', project, `${words} still keep work from when they were done; ${advice}`, 'need', {
        task: '',
        event: 'needs-you',
      })
      for (const t of list) t.keptNotifiedAt = now
      this.saveSoon()
    }
  }

  /** remove a Done task's kept work for good: its agent and space closed long ago in cleanup, so only the place goes */
  private async expireKept(t: TaskRec, expiry: number) {
    const p = this.places.space(t.project)
    if (!p || this.cleaning.has(t.id)) return
    if (this.agents.status(this.key(t)) === 'working') return // a turn running now could still change the work
    // a space opened again – or a herdr that stopped answering – is a reason to leave the work alone, not to guess
    if (await this.wt.spaceOf(t.worktree, labelOf(t)).catch(() => true)) return
    this.cleaning.add(t.id)
    try {
      const kept = t.kept ?? []
      const left = await this.wt.remove({ repo: p.path, wt: t.worktree, branch: t.branch, label: labelOf(t) })
      if (left.length) {
        // it still holds work: keep the record, back the clock off so the hourly sweep does not retry every hour
        t.keptAt = Date.now()
        this.saveNow()
        this.emit('news', t.project, `${t.id} could not remove its kept work: ${left.join(', ')}`, 'need', { task: t.id, event: 'needs-you' })
        return
      }
      // the last of its work is gone now, so its temp folder goes with it
      await this.clearTmp(t)
      t.worktree = undefined
      t.branch = undefined
      t.kept = undefined
      t.keptAt = undefined
      t.keptNotifiedAt = undefined
      this.saveNow()
      const days = expiry / 86_400_000
      this.emit('news', t.project, `${t.id} kept ${kept.join(', ')} past ${days} day${days === 1 ? '' : 's'} (tasks.keptExpiry): removed it`, 'need', { task: t.id, event: 'needs-you' })
    } finally {
      this.cleaning.delete(t.id)
    }
  }

  /**
   * Tasks that wait (queued after others, or held for room) with an agent, a herdr space and a worktree they got when
   * they were added, from before a waiting task was given none, each with what keeps it as it is: work in its worktree
   * or branch, your words to it beyond its brief, its agent at work, asking something, or past a few replies (it may have
   * begun). The rest can be parked; `notes`: what other agents wrote to it, which goes into its brief when it is.
   */
  async parkable(): Promise<{ t: TaskRec; keep?: string; notes: string[] }[]> {
    const out: { t: TaskRec; keep?: string; notes: string[] }[] = []
    for (const t of this.tasks.filter((t) => this.waitsToStart(t) && (t.worktree || this.agents.record(this.key(t))))) {
      const key = this.key(t)
      const st = this.agents.status(key)
      const held = await this.holds(t)
      const w = this.wordsTo(t)
      const keep =
        st === 'working'
          ? 'its agent is at work'
          : st === 'blocked' || this.asks(key)
            ? 'its agent asks something'
            : held.length
              ? held.join(', ')
              : w.yours
                ? `${w.yours === 1 ? 'a message of yours' : `${w.yours} messages of yours`} to it beyond its brief`
                : w.replies > PARK_REPLIES
                  ? `its agent replied ${w.replies} times: it may have begun`
                  : undefined
      out.push({ t, ...(keep ? { keep } : {}), notes: w.notes })
    }
    return out
  }

  /**
   * Park the tasks `parkable` finds nothing to keep in (only `ids`, when named): what other agents wrote to it goes into
   * its brief, its agent closes with its herdr space, its worktree and branch go, and it waits as a task added now does,
   * with none of them; its turn starts it on its brief. Returns those parked, and those left as they were with why.
   */
  async park(ids?: string[]): Promise<{ parked: string[]; kept: string[] }> {
    const want = ids?.map((i) => this.req(i).id)
    const parked: string[] = []
    const kept: string[] = []
    for (const { t, keep, notes } of await this.parkable()) {
      if (want && !want.includes(t.id)) continue
      if (keep) {
        kept.push(`${t.id}: ${keep}`)
        continue
      }
      const p = this.places.space(t.project)
      if (!p || !this.waitsToStart(t)) continue
      const key = this.key(t)
      this.cleaning.add(t.id)
      try {
        const r = await this.putAway(t, p.path, p.base)
        if (r.busy || r.kept.length) {
          kept.push(`${t.id}: ${r.kept.join(', ')}`)
          continue
        }
        // above the Settings block, plain, as a brief takes words written to a task with no agent (tell)
        if (notes.length) {
          const [work, how] = splitBrief(t.desc)
          t.desc = [work, `Written to this task while it waited:\n\n${notes.join('\n\n')}`, how].filter(Boolean).join('\n\n')
        }
        t.worktree = undefined
        t.branch = undefined
        t.reviewerNote = undefined
        this.briefing.delete(t.id)
        // a fresh start at its turn: its brief again, on what Settings say then, never the closed agent's session
        this.agents.forget(key)
        this.saveNow()
        this.settleOne(t)
        parked.push(t.id)
      } finally {
        this.cleaning.delete(t.id)
      }
    }
    return { parked, kept }
  }

  /** it waits for other tasks or for room, and its turn is what starts it: not a time, a stop, or the way back */
  private waitsToStart(t: TaskRec) {
    return (this.queued(t) || this.holding(t)) && !t.scheduled && !ended(t) && !t.stopped && !this.goesBack?.(t) && !this.starting.has(t.id) && !this.cleaning.has(t.id)
  }

  /** what was written to a task beyond its brief (the first of your messages): yours (a count), other agents' (as they
   *  wrote them, with who), and how many times its agent replied */
  private wordsTo(t: TaskRec) {
    const ms = this.chats.chat(this.key(t)).messages.filter((m) => m.text && !m.card)
    const yours = ms.filter((m) => m.who === 'you')
    const brief = yours[0]?.text!.trim().startsWith(t.title) ? 1 : 0
    return {
      yours: yours.length - brief,
      notes: ms.filter((m) => m.who === 'peer').map((m) => `${m.peer?.name ?? 'Another agent'}: ${m.text!.trim()}`),
      replies: ms.filter((m) => m.who === 'agent').length,
    }
  }

  /** finished tasks that kept a worktree or branch, and why: for shepherdr status. A task that kept work keeps its
   *  temp folder too, named here beside it so the human can find what the agent left there. */
  keptLeftovers() {
    return this.tasks
      .filter((t) => ended(t) && t.kept?.length)
      .map((t) => {
        const tmp = taskTmpDir(t.id)
        return `${t.id} ${t.kept!.join(', ')}${existsSync(tmp) ? `, temp folder ${tmp}` : ''}`
      })
  }

  /* ---------- you and coordinators ---------- */

  /**
   * A message to a task (task tell, or yours in its chat). `gate`: a coordinator's go to a task that waits (To do, or
   * held) waits for room on this machine; it says so. Yours always goes in at once. One queued after other tasks gets
   * it at once and stays queued: its agent clears the queue itself if the words are a go. `from`: another agent sent it
   * (its shell ran the command), so its agent reads who it came from, and the chat draws it as that agent's message.
   */
  async tell(id: string, text: string, { gate = false, from }: { gate?: boolean; from?: TellFrom } = {}): Promise<{ held?: HeldWhy }> {
    const t = this.req(id)
    // what its agent reads, once it has an agent to read it: another agent's message says who sent it, in the envelope
    // herdr's messaging writes (chatlines.fromAgents). A brief is never wrapped: those words are the task's own
    const said = from ? fromAgentLine({ ...from, to: `${t.id} agent` }, text) : text
    // a message to a task waiting for its time is the go: it starts now, on its brief with the words in it, and the time
    // it waited for is gone
    const wasScheduled = !!t.scheduled
    if (t.scheduled) {
      // the words start it now: it no longer waits for its time, nor for the tasks it was queued after (a hold would
      // drop them too)
      this.materialize(t)
      t.scheduled = undefined
      t.after = undefined
      this.armDue()
    }
    // a stopped task is no wait for room: its agent is closed, and the words start it again where it is
    const waits = wasScheduled || (this.statusOf(t) === 'todo' && !t.stopped) || this.holding(t)
    const r = gate && waits && !ended(t) ? this.startGate(t) : {}
    if (r.why) {
      if (!t.worktree) {
        // its brief takes the words, as below, plain: a brief is its own words, never another agent's envelope; it
        // starts on it once there's room
        const [work, how] = splitBrief(t.desc)
        t.desc = [work, text, how].filter(Boolean).join('\n\n')
        this.hold(t, r.why, undefined, true) // the words just added to its brief must survive a hard kill
      } else this.hold(t, r.why, { text: t.held?.go ? `${t.held.go}\n\n${said}` : said, why: 'its coordinator said go', plain: true })
      return { held: r.why }
    }
    if (!t.worktree && !this.starting.has(t.id)) {
      // above the defaults Shepherdr ended the brief with, so it wins over them like the rest of the brief: plain, as
      // a brief is
      const [work, how] = splitBrief(t.desc)
      t.desc = [work, text, how].filter(Boolean).join('\n\n')
      // a message is the go, as for one at work: what a stop left (stopped, To do, paused) goes with it, so the task it
      // starts reads as it is (working) and counts against the machine's limit
      t.held = undefined
      t.stopped = undefined
      t.todo = undefined
      t.paused = undefined
      t.reported = false
      this.wrote.set(t.id, Date.now())
      await this.startTask(t)
      return {}
    }
    // one at rest waiting on you goes back to work on its base as it is now (beforeWords); a reviewer Settings changed
    // while it waited goes in with the first message that reaches it
    const reviewer = this.takeNote(t)
    const note = await this.beforeWords(t.id)
    const since = Date.now()
    await this.agents.send(this.key(t), [said, reviewer, note].filter(Boolean).join('\n\n'), { ensure: () => this.launch(t) })
    this.youWrote(this.key(t), { since })
    return {}
  }

  /** the way a message behind the chat starts its agent again: never one whose last start failed, which is the human's
   *  to try again by writing (start.ts); what waits for it goes in at once when it does */
  private starter(t: TaskRec) {
    return () =>
      this.startFailedAt(this.key(t)) !== undefined
        ? Promise.resolve(null)
        : // never started (a scheduled task whose time came, or one that was held): it gets its worktree and its brief
          t.worktree && existsSync(t.worktree)
          ? this.launch(t)
          : this.startTask(t)
  }

  /** a task held before it ever started: it has no agent yet, so what you write starts it (tell) */
  unstarted(id: string) {
    const t = this.task(id)
    return !!t && !t.worktree && !this.starting.has(t.id) && !ended(t)
  }

  /**
   * Stop a task: its agent and its herdr space close. Its work stays: a worktree with unsaved or unmerged work is kept,
   * one with none goes with its branch. Writing to it again opens its space (or makes its worktree) and resumes it.
   */
  async stopTask(id: string): Promise<string[]> {
    const t = this.req(id)
    this.dropTaskGate(t)
    t.stopped = true
    this.endReview(t.id)
    // To do, as task pause leaves it: its agent is closed, and writing to it is how it starts again. A start that failed
    // is no longer what it waits on (writing tries it again, and says so if it fails again); a time it waited for is
    // dropped too, so it does not start by itself while it is stopped
    if (t.scheduled) {
      // the Settings it would have taken are built now, so writing to it later starts it on them; then no time is left
      // for it to start by itself while it is stopped
      try {
        this.materialize(t)
      } catch {
        /* its project is gone: its start says so */
      }
      t.scheduled = undefined
      this.armDue()
    }
    t.todo = true
    t.paused = undefined
    t.trouble = undefined
    t.startTrouble = undefined
    this.briefing.delete(t.id)
    this.settle(t)
    const key = this.key(t)
    await this.agents.interrupt(key)
    // closed before anything is looked at, so it changes nothing more
    await this.agents.finish(key)
    this.emit('gone', t, false)
    const p = this.places.space(t.project)
    if (!p || !t.worktree || ended(t) || this.cleaning.has(t.id)) return []
    this.cleaning.add(t.id)
    try {
      return (await this.putAway(t, p.path, p.base)).kept
    } finally {
      this.cleaning.delete(t.id)
    }
  }

  /**
   * Delete a task for good (only when the human plainly asks): its agent stops, its herdr space closes, its worktree
   * and branch go, its chat log and its record too, so it leaves every list. Nothing is posted. Refused while its
   * worktree or branch holds work its base lacks, unless forced; a merged task's commits stay on main. Returns what
   * could not be removed.
   */
  async deleteTask(id: string, opts: { force?: boolean } = {}): Promise<string[]> {
    const t = this.req(id)
    if (this.starting.has(t.id) || this.cleaning.has(t.id)) throw new Error(`${t.id} is starting or being put away: try again in a moment`)
    const p = this.places.space(t.project)
    const key = this.key(t)
    // stop its gate first: a merge waiting in it would hold the repo's merge promise for the whole limit
    this.dropTaskGate(t)
    // a merge under way in its repo goes first: never its worktree removed under it
    if (p) await this.runner.merging.get(p.path)
    if (!this.task(t.id)) throw new Error(`No task ${id}`)
    const holds = async (stopped = '') => {
      if (opts.force) return
      const held = await this.holds(t)
      // what it holds goes with the error too, for the screen to ask whether to lose it
      if (held.length)
        throw Object.assign(new Error(`Not deleted: ${t.id} holds ${held.join(', ')}.${stopped} Merge or save that work first, or delete with --force to lose it.`), { held, stopped: !!stopped })
    }
    await holds()
    this.cleaning.add(t.id)
    try {
      await this.agents.interrupt(key)
      await this.agents.finish(key)
      // its agent may have written something before it closed: it stays stopped, and writing to it resumes it
      await holds(' Its agent was stopped (writing to it starts it again).').catch((e) => {
        t.stopped = true
        this.saveNow()
        throw e
      })
      const left = p ? await this.wt.remove({ repo: p.path, wt: t.worktree, branch: t.branch, label: labelOf(t) }) : []
      if (!p && t.worktree && existsSync(t.worktree)) left.push(`${t.worktree} (its project is gone)`)
      // no task left to own its folder: stop what runs from it and remove it as part of the delete
      await this.clearTmp(t)
      clearTimeout(this.later.get(t.id))
      for (const m of [this.later, this.wrote]) m.delete(t.id)
      this.data.tasks = this.data.tasks.filter((x) => x !== t)
      this.emit('gone', t, true)
      this.chats.forget(key)
      this.agents.forget(key)
      this.saveNow()
      // a task queued after it waits on you now
      this.recheck()
      return left
    } finally {
      this.cleaning.delete(t.id)
    }
  }

  /* ---------- archiving ---------- */

  /**
   * Trim a task's chats' attachments when it archives, by its space's tasks.inboxKeep. Off (the default) keeps today's
   * behaviour: a chat's files stay until the task is deleted outright, which still removes its whole inbox.
   */
  private pruneTaskInbox(t: TaskRec, now: number) {
    const keep = inboxKeepMs(this.settings.get('tasks.inboxKeep', this.nameOf(t)))
    if (keep === null) return 0
    return pruneInbox(`${t.id}/Agent`, keep, now) + pruneInbox(`${t.id}/Reviewer`, keep, now)
  }

  /**
   * Archive a task: it leaves every list and count, keeping its record, chat and summary (search and its place's
   * Archived view find it). A task whose agent runs is stopped first, as with task stop: its work stays.
   */
  async archive(id: string): Promise<{ kept: string[]; stopped: boolean }> {
    const t = this.req(id)
    if (t.archived) return { kept: [], stopped: false }
    this.dropTaskGate(t)
    t.archived = Date.now()
    this.pruneTaskInbox(t, t.archived)
    t.pinned = undefined
    clearTimeout(this.later.get(t.id))
    this.quiet(t)
    const stopped = this.agents.status(this.key(t)) !== 'gone' && !ended(t)
    const kept = stopped ? await this.stopTask(t.id) : []
    // its shared browser closes too (stopping it already did)
    if (!stopped) this.emit('gone', t, ended(t))
    // a finished task's agent may still be about: put away as merging would
    if (ended(t) && !t.cleaned && this.agents.status(this.key(t)) !== 'working') this.cleanup(t, true).catch(() => undefined)
    // a natural point to sweep up records orphaned by a delete whose cleanup did not finish (PERFS-12)
    this.pruneAgentRecords()
    return { kept, stopped }
  }

  /** bring an archived task back into its lists, as it is now: nothing about it is news */
  unarchive(id: string) {
    const t = this.req(id)
    if (!t.archived) return t
    t.archived = undefined
    t.unarchived = Date.now()
    this.quiet(t)
    // one that waited for a time meanwhile: its time may have come while it was away
    if (t.scheduled) {
      this.armDue()
      this.duePass(undefined, 'while it was archived')
    }
    return t
  }

  /** pin a task to the top of its lists (on) or unpin it; an archived one can't be pinned */
  pin(id: string, on: boolean) {
    const t = this.req(id)
    if (on && t.archived) throw new Error(`${t.id} is archived: unarchive it first (shepherdr task unarchive ${t.id})`)
    if (!!t.pinned === on) return t
    t.pinned = on ? Date.now() : undefined
    this.saveNow()
    return t
  }

  /** a task's project's name, for its defaults */
  private nameOf(t: TaskRec) {
    return this.places.space(t.project)?.name
  }

  /** Done tasks archive themselves once tasks.archiveAfter has passed since they finished (or were last brought back) */
  autoArchive(now = Date.now()) {
    // each after its own project's tasks.archiveAfter (off: never); never one whose agent you are talking to (it
    // works): its row would vanish mid-conversation
    const after = (t: TaskRec) => archiveAfterMs(this.settings.get('tasks.archiveAfter', this.nameOf(t)))
    const due = this.tasks.filter((t) => {
      const ms = after(t)
      return ms !== null && !t.archived && this.statusOf(t) === 'done' && this.agents.status(this.key(t)) !== 'working' && now - Math.max(t.doneAt ?? t.updated, t.unarchived ?? 0) >= ms
    })
    for (const t of due) {
      t.archived = now
      this.pruneTaskInbox(t, now)
      t.pinned = undefined
    }
    if (due.length) this.save()
    return due.length
  }

  /** a message sent to a task agent asks something of it: it is working again, not done. `go`: false for an answer in
   *  its CLI's own menu or question, which is no go for a queued task. `since`: when the send began, so a start that
   *  failed because of these very words is not taken for one an earlier write failed (it stays, and is said) */
  youWrote(key: string, { go = true, since }: { go?: boolean; since?: number } = {}) {
    const [id] = key.split('/')
    const t = this.task(id)
    if (!t) return
    // a message to a Done task's agent (which keeps its chat) starts a new turn: remember it on the task itself, so a
    // restart cannot lose it and the stuck-agent grace starts from this turn, not from when the task was finished
    this.wrote.set(t.id, Date.now())
    t.spokenAt = Date.now()
    this.saveSoon()
    // writing to an archived task brings it back: you talk to it again
    if (t.archived) this.unarchive(t.id)
    if (ended(t)) return
    // writing to it is how a start that failed is tried again: not the start these very words just failed
    if (since === undefined || (this.failedStarts.get(key)?.at ?? 0) < since) this.started(key)
    // a merge already going in is not undone by words that reach its agent: the gate, the checks and the merge carry
    // on, and the task keeps reading Merging until they end. Only a task not in flight goes back to its agent's turn.
    const inFlight = !!t.landing && t.landing.step !== 'rebase' && (this.runner.landings.has(t.id) || !!t.gateRun)
    if (!inFlight) {
      t.reported = false
      t.landing = undefined
    }
    t.stopped = undefined
    // talking to it is the go, or a change to the brief: it says so again if it still waits. Queued, it stays so: its
    // agent decides from the words whether they are a go, and clears its queue itself (task queue --after none)
    t.todo = undefined
    t.paused = undefined
    t.going = undefined
    // what it was held with is said already, or overtaken by what you wrote
    if (go) t.held = undefined
    this.settle(t)
    this.settleSoon(t, ANSWER_GRACE + 500)
  }

  /** A launch error is superseded only by verified private routing and a live owning agent.
   * Progress reports, queued messages and old hooks alone are not evidence of recovery. */
  routeRecovered(key: string) {
    const t = this.task(key.split('/')[0])
    if (!t || key !== this.key(t)) return

    const st = this.agents.status(key)
    if (t.trouble !== ROUTING_FAILURE || t.stopped || ended(t) || !this.agents.routed(key) || (st !== 'working' && st !== 'blocked')) return false
    t.trouble = undefined
    this.settle(t)
    this.save()
  }

  /** an agent's state changed in herdr */
  agentStatus(key: string) {
    const [id, role] = key.split('/')
    const t = this.task(id)
    if (!t || !role) return
    const st = this.agents.status(key)
    // a reviewer or attempt from before tasks had one agent only: put it away
    if (role !== 'Agent') {
      if (st !== 'gone' && !this.agents.record(key)?.finished) this.agents.finish(key).catch(() => undefined)
      return
    }
    if (ended(t)) {
      if (st === 'working') this.endDoneWorking(t).catch(() => undefined)
      else if (!t.cleaned) this.cleanup(t).catch(() => undefined)
      return
    }
    this.begun(t)
    // at work: the go reached it, and a start that failed is over
    if (st === 'working') {
      this.started(key)
      if (t.going) t.going = undefined
      if (t.held?.takeover && !this.handing.has(t.id)) {
        t.held = undefined
        this.saveSoon()
      }
    }
    // paused, it stopped; at work again on its own after that, it isn't paused any more
    if (t.paused && st !== 'working') t.paused = 'idle'
    else if (t.paused === 'idle' && st === 'working') {
      t.paused = undefined
      t.todo = undefined
    }
    if (st === 'working' || st === 'blocked') {
      clearTimeout(this.later.get(t.id))
      this.settle(t)
    } else this.settleSoon(t)
  }

  /** what the provider did to its agent's turn changed (retry.ts): waiting, trying again, or given up */
  retried(key: string) {
    const t = this.task(key.split('/')[0])
    if (t && key === this.key(t)) this.settle(t)
  }

  /** a start stopped on a screen of its own (start.ts): the task waits on you for it now, not at the next look */
  screenCard(key: string) {
    const t = this.task(key.split('/')[0])
    if (t && key === this.key(t) && !ended(t)) this.settle(t)
  }

  /** automations: tasks of a project, by status (archived ones left out) */
  count(project: string, status: TaskStatus) {
    return this.tasks.filter((t) => t.project === project && !t.archived && this.statusOf(t) === status).length
  }
}
