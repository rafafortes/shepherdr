// The demo source: the prototype's fictional world, alive. Answers, merges, reactions and the rest change it the way
// the real thing would, so every screen and case can be walked through without touching real agents.
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ADVISOR_AT_ONCE, waitingKind } from '../../shared/apply-waiting.ts'
import { unblockOfEntry } from '../../shared/model-caps.ts'
import { DICTATE_CAP, DICTATE_TOO_LONG } from '../../shared/dictate.ts'
import { isPriorityLevel, NOT_A_PRIORITY, type PriorityChange, priorityLevelOf, priorityRank, RAISED_LEVELS, raisedLevelOf } from '../../shared/priority.ts'
import { type Picks, pickKey, picksIn, withPin, withRecent } from '../../shared/picks.ts'
import {
  type Action,
  type ActivityAsk,
  type AddSpace,
  type Artifact,
  apart,
  artifactQuote,
  asEmoji,
  type Chat,
  cardMessage,
  type FolderEntry,
  type Folders,
  type LimitsQueue,
  type Machine,
  type Message,
  type ModelRanking,
  modeCard,
  type Need,
  nameProblem,
  type Place,
  type PriorityInfo,
  type RankingQuery,
  type Snapshot,
  slugify,
  type Task,
  type TaskStatus,
  type GateLogAsk,
  type TermScreen,
  type UpdateCard,
  type WorktreeAsk,
} from '../../shared/types.ts'
import { clockWords } from '../../shared/when.ts'
import { accountIds } from '../live/cli-accounts.ts'
import { pilotLine } from '../live/heartbeat.ts'
import { liveOK } from '../live/live-switch.ts'
import { rebriefReviewer, settingsBlock } from '../live/prompts.ts'
import { harnessProblem, harnessWords, type RestartAllRow, restartAllWords, restartClis } from '../live/restart.ts'
import { type RoomInput, withRooms } from '../live/rooms.ts'
import { secretPages, Vault } from '../live/secrets.ts'
import { CLI_NAME, defaultOf, kindOf, type Level, ownAction, repositorySection } from '../live/settings.ts'
import { nextWords } from '../live/trigger.ts'
import { Emitter, type Source, type SourceEvents } from '../source.ts'
import { demoActivity } from './activity.ts'
import { ARTIFACT_DATA, ARTIFACT_HTML, thumb } from './artifacts.ts'
import { DEMO_PRS, demoWorktree } from './code.ts'
import { demoGateLog } from './gate-log.ts'
import * as D from './data.ts'

const DEFAULT_WAYS = {
  review: defaultOf('brief.review') !== 'off',
  mustFix: defaultOf('review.mustFix')!,
  rounds: Number.parseInt(defaultOf('review.rounds')!, 10),
  merge: defaultOf('brief.merge')!,
  waitChecks: defaultOf('brief.merge') === 'after GitHub checks',
}
const DEFAULT_REVIEWER = { kind: kindOf(defaultOf('reviewer.agent')!)! }
/** who set a demo task's priority and why, as its brief's Settings block says it (the last change of its log) */
const demoWho = (id: string) => {
  const last = D.demoPriorityLogs()[id]?.at(-1)
  return last ? { by: last.by, ...(last.why ? { why: last.why } : {}) } : {}
}

import { shortUrl } from '../../shared/browser.ts'
import { deleteSection, moveSpace, newSection, PINNED, type PlaceOrder, renameSection, type SectionDefs, sectionProblem, setOrder, sortPlaces } from '../../shared/order.ts'
import { Browsers } from '../live/browser.ts'
import { excerpt } from '../live/chatlines.ts'
import { EvalLedger, type EvalTaskRecord } from '../live/eval-ledger.ts'
import { entryPatterns, type HeldFact, knownOf, limitsView, queueView } from '../live/limits-view.ts'
import { computeModelRanking } from '../live/model-ranking.ts'
import { findModel, type Model, rawOf, SCOPED_CLIS, TABLE } from '../live/models.ts'
import { ModelCatalog, tierIn } from '../live/model-catalog.ts'
import { chainDefault, namedModels, replaceModel } from '../live/model-chains.ts'
import { applyMove, availableView, movePlan } from '../live/models-available.ts'
import { modelsMatrix } from '../live/models-matrix.ts'
import { capsTextOf, keyOf, type LiveAgent, modelsSummary, patternName, type TaskFact } from '../live/models-summary.ts'
import { ProfileSchedules } from '../live/profile-schedule.ts'
import { ProfileStore, Profiles, type Site } from '../live/profiles.ts'
import { ModelPolicy, policyAnswer, PolicyStore } from '../live/model-policy-run.ts'
import { EXERCISE_VERSION } from '../live/model-test.ts'
import { DEMO_NO_TEST, ModelTests, testsView } from '../live/model-tests.ts'
import { periodOf, periodWords, providerOf, type UsagePeriod, usageWindow } from '../live/usage-ledger.ts'
import { demoQuota, demoQuotaHold, demoUsage } from './usage.ts'
import { switchLastOf } from '../live/quota-switch.ts'
import { quotaWords, untilWords, waitShort } from '../live/engine/choose.ts'

let seq = 1000
const id = () => `d${++seq}`

// Claude Code's models and levels as live has them when it can't ask it (models.ts), on Opus at high
const CLAUDE_CONTROLS = () => ({
  models: TABLE.claude.models.map((m) => m.label),
  model: 1,
  efforts: [...TABLE.claude.efforts],
  effort: 2,
})
/** a typed path, the way the demo's made-up folders are named: ~/dev/x, no trailing slash */
function demoPath(path: string) {
  const parts: string[] = []
  for (const seg of path.trim().replace(/^~\/?/, '').split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  if (path.trim().startsWith('/')) throw new Error('Only folders in your home can be added.')
  return ['~', ...parts].join('/')
}

// as live: other CLIs change model and effort only in their own pickers
const OTHER_CONTROLS = () => ({ models: [], model: 0, efforts: [], effort: 0 })

const DAY = 86_400_000
const HOUR = 3_600_000

/** OpenCode's models in the demo, where no CLI runs to list them: the ones its usage names. The free one is free by its price */
const DEMO_OPENCODE: Model[] = [
  { id: 'opencode/minimax-m3.1-flash-free', label: 'MiniMax M3.1 Flash Free', efforts: [], meta: { cost: { input: 0, output: 0 } } },
  { id: 'opencode-go/deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', efforts: [] },
]

/**
 * The demo's finished tasks, as the evaluation ledger keeps them: the five CLIs on two or more spaces each, with the
 * takeovers, stalls, gate refusals and lost review rounds a ranking is for, and the human's ratings of a few of them.
 * The ids of two of them are the demo's own done tasks (GTM-12, GTM-9), so a rating given in Settings → Models → Ranking
 * shows on their rows too.
 */
function demoEvalRecords(now: number): EvalTaskRecord[] {
  const out: EvalTaskRecord[] = []
  const models: { key: string; spaces: [string, string]; n: number; effort?: string; cost?: number; tokens: number; turns: number }[] = [
    { key: 'claude/claude-opus-5-5', spaces: ['gtm', 'herdr-projects'], n: 9, effort: 'high', tokens: 180_000, turns: 1 },
    { key: 'codex/gpt-6-sol', spaces: ['herdr-projects', 'gtm'], n: 7, effort: 'medium', tokens: 120_000, turns: 2 },
    { key: 'pi.spark/qwen3.8-flash-next', spaces: ['lilla-varlden', 'gtm'], n: 6, effort: 'low', cost: 0.02, tokens: 90_000, turns: 3 },
    { key: 'opencode.opencode-go/deepseek-v4.1-flash', spaces: ['herdr-projects', 'lilla-varlden'], n: 5, effort: 'medium', cost: 0.01, tokens: 70_000, turns: 2 },
    { key: 'agy/gemini-3.8-flash', spaces: ['gtm', 'lilla-varlden'], n: 5, tokens: 60_000, turns: 4 },
  ]
  const reviewers = models.map((m) => m.key)
  let n = 0
  for (const m of models) {
    for (let i = 0; i < m.n; i++) {
      const merged = i % 4 !== 3
      const reviews = merged ? 1 + (i % 3) : 0
      const doneAt = now - (i + 1) * DAY - (n % 7) * HOUR
      const space = m.spaces[i % 2] ?? m.spaces[0] ?? 'gtm'
      const reviewer = reviewers[(models.indexOf(m) + 1 + i) % reviewers.length] ?? m.key
      const rating = i % 3 === 0 ? { vote: 'up' as const, ...(i === 0 ? { tags: ['tests'] } : {}) } : i % 5 === 4 ? { vote: 'down' as const, tags: ['scope'] } : undefined
      const switched = i % 5 === 0
      const id = m.key.startsWith('claude') && i === 0 ? 'GTM-12' : m.key.startsWith('agy') && i === 0 ? 'GTM-9' : `DEMO-${n + 30}`
      out.push({
        id,
        title: i % 2 ? 'Fix the webhook retry' : 'Document the skills folder',
        space,
        created: doneAt - 3 * HOUR,
        started: doneAt - 2 * HOUR,
        reportedAt: doneAt - 30 * 60_000,
        doneAt,
        outcome: merged ? 'merged' : 'closed',
        primaryKey: m.key,
        ...(m.effort ? { primaryEffort: m.effort } : {}),
        models: [
          {
            key: switched ? reviewer : m.key,
            ...(m.effort ? { effort: m.effort } : {}),
            tokens: m.tokens + i * 10_000,
            calls: 20 + i * 3,
            ...(m.cost !== undefined ? { cost: m.cost + i * 0.002 } : {}),
            activeMs: (30 + i * 5) * 60_000,
            errors: i % 4 === 0 ? 1 : 0,
            firstAt: doneAt - 2 * HOUR,
            lastAt: doneAt - 30 * 60_000,
          },
        ],
        switched,
        ...(switched ? { tookOverFrom: m.key, tookOverWhy: 'Out of allowance' } : {}),
        onBackup: false,
        reviews,
        rebaseReviews: 0,
        lostReviews: i % 6 === 5 ? 1 : 0,
        reviewsAdded: i === 2 ? 1 : 0,
        unreviewed: false,
        stalled: i % 4 === 0,
        trouble: i % 9 === 0,
        gatePassed: merged ? 2 : 1,
        gateRefused: i % 5 === 0 ? 1 : 0,
        preflightPassed: merged ? 1 : 0,
        preflightRefused: i % 7 === 3 ? 1 : 0,
        advisorCalls: i % 2,
        humanTurns: m.turns + (i % 3),
        activeMs: (30 + i * 5) * 60_000,
        wallMs: (45 + i * 6) * 60_000,
        tokens: m.tokens + i * 10_000,
        calls: 20 + i * 3,
        ...(m.cost !== undefined ? { cost: m.cost + i * 0.002 } : {}),
        reviewerRuns: [
          ...(reviews ? [{ key: reviewer, round: 1, at: doneAt - 90 * 60_000 }] : []),
          ...(reviews > 1 ? [{ key: reviewer, round: 2, at: doneAt - 60 * 60_000 }] : []),
          ...(reviews > 2 ? [{ key: reviewer, round: 3, at: doneAt - 40 * 60_000 }] : []),
          ...(i % 6 === 5 ? [{ key: reviewer, round: Math.max(1, reviews), at: doneAt, lost: true }] : []),
        ],
        ...(rating ? { rating: { ...rating, at: doneAt + HOUR } } : {}),
      })
      n++
    }
  }
  return out
}

export class DemoWorld extends Emitter<SourceEvents> implements Source {
  readonly kind = 'demo' as const
  /** the screen's proof of its own writes (SEC-04), a fixed value here so a browser test can see it on a setting write */
  readonly writeCapability = 'd'.repeat(64)
  /** a stand-in for the whole waiting line, set by a test that needs hundreds of waiting tasks on this page */
  queueOverride?: LimitsQueue
  /** a test that needs the page with nothing waiting sets this */
  waitingEmpty?: boolean
  places: Place[] = D.places()
  machines: Machine[] = D.machines()
  /** the sidebar's order the human dragged */
  order: PlaceOrder = {}
  /** the sections the human made in the sidebar */
  groups: SectionDefs = {}
  /** how far you have read each chat: the demo's own messages count as read, what comes after it starts doesn't */
  read: Record<string, number> = { '*': Date.now() + 1000 }
  // every brief ends with its Settings block, as a live one does: HP-204's with two lines changed, one by its
  // coordinator and one by its space
  /** Settings → Models → Ranking in the demo: the fictional finished tasks, in memory only */
  evals = (() => {
    const ledger = new EvalLedger(undefined, true)
    const now = Date.now()
    for (const rec of demoEvalRecords(now)) ledger.recordTask(rec)
    return ledger
  })()
  /** Settings → Models → Available models in the demo (model-catalog.ts): each CLI's list read two days ago, then one free
   *  OpenCode model listed a day ago. In memory only */
  catalog = (() => {
    const catalog = new ModelCatalog(true)
    const now = Date.now()
    for (const kind of SCOPED_CLIS) {
      const c = rawOf(kind)
      catalog.observe(kind, kind === 'opencode' ? DEMO_OPENCODE : [...(c?.models ?? []), ...(c?.others ?? [])], now - 2 * DAY)
    }
    const nova: Model = { id: 'opencode/demo-nova-free', label: 'Nova Free', efforts: [], meta: { cost: { input: 0, output: 0 } } }
    catalog.observe('opencode', [...DEMO_OPENCODE, nova], now - DAY)
    return catalog
  })()
  /** the demo tasks that keep backups of their own (task add --set): a backup change's question reaches them */
  ownBackups = new Set<string>()
  tasks: Task[] = D.tasks().map((t) => ({
    base: 'main',
    ...(DEMO_PRS[t.id] ? { ...t, pr: DEMO_PRS[t.id] } : t),
    desc: `${t.desc}\n\n${settingsBlock(
      t.id,
      t.id === 'HP-204'
        ? { ways: { ...DEFAULT_WAYS, rounds: 1, merge: 'ask me first' }, reviewer: DEFAULT_REVIEWER, by: { rounds: 'task', merge: 'space' } }
        : { ways: DEFAULT_WAYS, reviewer: DEFAULT_REVIEWER, ...(t.priorityLevel ? { priority: { level: t.priorityLevel, ...demoWho(t.id) } } : {}) },
    )}`,
  }))
  /** the changes of priority of the demo's tasks, newest last: the Priority… dialog's log */
  priorityLogs: Record<string, PriorityChange[]> = D.demoPriorityLogs()
  chats: Record<string, Chat> = D.chats()
  asks: Record<string, string> = { ...D.ASKS }
  /** each machine's defaults at their levels, as live */
  stores = D.settingStores()
  /** the worker each waiting task starts on, as Start with… picked it (by task id) */
  workers = new Map<string, { kind: string; model?: string; effort?: string }>()
  /** each place's HEARTBEAT.md as edited here */
  checklists: Record<string, string> = {}
  /** the places whose Run now woke its coordinator a moment ago */
  waking: Record<string, boolean> = {}
  pluginsOff: string[] = []
  /** Settings → Models → profiles: kept in memory, as the demo's settings are (profiles.ts) */
  private profileStore = new ProfileStore(true)
  /** Settings → Models → Summary: a week of usage, in memory (usage.ts); a test seeds a provider's quota figure here, as a
   *  read would leave it */
  usage = demoUsage()
  profiles = new Profiles(
    this.profileStore,
    () => this.profileSite(),
    () => {
      this.sections = D.settings(this.stores, this.checklists, this.pluginsOff)
      this.emit('snapshot')
    },
  )
  /** the model tests in the demo: the two free OpenCode models the demo's plan offers passed a day ago, so they are offered as before. The
   *  demo never runs a test (model-test.ts), and keeps its results in memory */
  tests = (() => {
    const tests = new ModelTests(true)
    const passed = { at: Date.now() - DAY, result: 'pass' as const, why: '13 of 13 cases', ms: 20_000, exercise: EXERCISE_VERSION, tries: 1 }
    for (const key of ['opencode.opencode/demo-nova-free', 'opencode.opencode/minimax-m3.1-flash-free']) tests.seed(key, passed)
    return tests
  })()
  /** Settings → Models → policy in the demo: its proposals over the demo's settings, catalog and finished tasks, kept in memory
   *  (model-policy-run.ts); the demo's Settings are set to suggest, so the plan has its proposals */
  policy = new ModelPolicy(
    new PolicyStore(true),
    (now) => ({
      settings: this.stores[D.DEMO_HOST],
      catalog: this.catalog.view(now, tierIn(this.stores[D.DEMO_HOST])),
      tasks: this.evals.allTasks(),
      tests: this.tests.all(),
      spaces: this.matrixSpaces(),
    }),
    () => {
      this.sections = D.settings(this.stores, this.checklists, this.pluginsOff)
      this.emit('snapshot')
    },
  )
  /** the profiles' schedules, as the live one keeps them; the demo runs one only when a test ticks it (no clock of its own) */
  profileSchedules = new ProfileSchedules(this.profileStore, this.profiles, {
    zone: () => this.stores[D.DEMO_HOST]!.zone(),
    main: () => true,
    retune: () => ['The demo does not move waiting tasks.'],
    report: (text) => {
      // the home space's chat, as the live one puts it: a card there (the demo sends no alert)
      const home = this.places.find((p) => p.home && p.machine === D.DEMO_HOST)?.chat
      if (home) {
        ;(this.chats[home]?.messages ?? []).push(cardMessage({ id: `profile-schedule-${Date.now()}`, text }, Date.now()))
        this.emit('chat', home)
      }
      this.emit('snapshot')
    },
  })
  bases: Record<string, string> = Object.fromEntries(this.places.filter((p) => p.level === 2 && !p.id.endsWith(':~')).map((p) => [p.id, 'main']))
  sections = D.settings(this.stores)
  /** agents' secrets, in memory only */
  vault = new Vault('', D.secrets())
  automations = structuredClone(D.AUTOMATIONS)
  /** the human's pinned and recent models here, in memory: one world's picks never reach another's */
  picks: Picks = { pinned: [], recent: [] }
  artifacts: Artifact[] = D.artifacts()
  /** what each artifact's page sent, by the HTML version it was sent from */
  artifactSent: Record<string, { html: number; text: string }> = {}
  termInput: Record<string, string> = {}
  files: Record<string, () => Blob> = { ...D.FILES }
  /** files uploaded for a chat (chat, newline, path): each can be seen before it is sent */
  private uploaded = new Set<string>()
  /** a real shared browser for the demo's tasks, to review the Browser panel (SHEPHERDR_DEMO_BROWSER=1 and
   *  agent-browser): in its own namespace, its profiles in a temporary folder */
  browsers = process.env.SHEPHERDR_DEMO_BROWSER
    ? new Browsers({
        host: D.DEMO_HOST,
        user: () => 'Elias',
        working: () => false,
        tell: () => undefined,
        env: (task) => ({ AGENT_BROWSER_NAMESPACE: 'shepherdr-demo', AGENT_BROWSER_SESSION: task, AGENT_BROWSER_PROFILE: join(tmpdir(), 'shepherdr-demo', 'browser', task) }),
      })
    : null

  constructor() {
    super()
    // a task's first message is its whole brief, Settings block and all, as a live one's is
    for (const t of D.tasks()) {
      const first = this.chats[`${t.id}/Agent`]?.messages[0]
      const desc = this.tasks.find((x) => x.id === t.id)?.desc
      if (first?.who === 'you' && t.desc && desc && first.text?.includes(t.desc)) first.text = first.text.replace(t.desc, desc)
    }
    // timestamps: Shepherdr's update cards were posted before the messages now in the chats
    let at = 1
    const cards: Record<string, Message[]> = {}
    for (const t of this.tasks.filter((x) => !x.archived && (x.status === 'need' || x.status === 'ready' || x.status === 'done'))) {
      const card: UpdateCard = {
        id: `card-${t.id}`,
        task: t.id,
        status: t.status,
        text: t.status === 'done' ? 'is merged' : t.status === 'ready' ? 'is ready to merge' : `needs you: ${t.sub ?? ''}`,
        pr: t.pr,
      }
      ;(cards[t.place] ??= []).push(cardMessage(card, at++))
    }
    // a working task that went quiet, and a project whose main went red
    const quiet = this.tasks.find((x) => !x.archived && x.status === 'work')
    if (quiet) (cards[quiet.place] ??= []).push(cardMessage({ id: `card-${quiet.id}-stalled`, task: quiet.id, status: 'work', text: 'may be stuck: quiet for 25m' }, at++))
    if (quiet) cards[quiet.place].push(cardMessage({ id: 'card-main-red', red: 'main', text: 'went red: Check failed' }, at++))
    for (const c of Object.values(this.chats)) {
      c.controls = c.cli === 'Claude Code' ? CLAUDE_CONTROLS() : OTHER_CONTROLS()
      c.agent = c.cli === 'Claude Code' ? { kind: 'claude', model: 'claude-opus-5-5', modelLabel: 'Opus 5.5', effort: 'high' } : { kind: kindOf(c.cli) ?? 'codex' }
      for (const m of c.messages) m.at = at++
      if (cards[c.key]) c.messages.unshift(...cards[c.key])
    }
    // a space whose Settings now say another CLI for its coordinator than the one it runs on
    const moved = this.places.find((p) => !p.home && this.chats[p.chat])
    if (moved) this.chats[moved.chat].restart = { on: 'Claude Code', want: 'Codex' }
  }

  /* ---------- adding projects ---------- */

  /** made-up folders: each machine's from the data, plus the ones made here */
  private folderTree: Record<string, Map<string, boolean>> = Object.fromEntries(
    Object.entries(D.FOLDERS).map(([m, fs]) => {
      const tree = new Map<string, boolean>()
      for (const f of fs) {
        const parts = `~/${f.replace(/\*$/, '')}`.split('/')
        for (let i = 2; i < parts.length; i++) if (!tree.has(parts.slice(0, i).join('/'))) tree.set(parts.slice(0, i).join('/'), false)
        tree.set(parts.join('/'), f.endsWith('*'))
      }
      return [m, tree]
    }),
  )

  /** where the projects added here live; the demo's own ones are in ~/dev */
  private addedAt: Record<string, string> = {}

  private projectPath(p: Place) {
    return this.addedAt[p.id] ?? `~/dev/${p.name}`
  }

  /* ---------- a task's worktree (code.ts) ---------- */

  async activity(ask: ActivityAsk) {
    return demoActivity(ask)
  }

  async worktree(ask: WorktreeAsk) {
    return demoWorktree(
      ask,
      this.tasks.some((t) => t.id === ask.task && t.agent),
    )
  }

  async gateLog(ask: GateLogAsk) {
    return demoGateLog(ask)
  }

  async folders(machine: string, path: string): Promise<Folders> {
    const tree = this.folderTree[machine]
    if (!tree) throw new Error(machine ? `Can't reach ${machine} right now.` : 'Pick a machine.')
    const at = demoPath(path)
    const added = new Set(this.places.filter((p) => !p.home && p.machine === machine).map((p) => this.projectPath(p)))
    const entry = (p: string): FolderEntry => ({ name: p.split('/').pop()!, path: p, repo: !!tree.get(p), added: added.has(p) || undefined })
    const kids = [...tree.keys()].filter((p) => p.startsWith(`${at === '~' ? '~' : at}/`) && !p.slice(at.length + 1).includes('/'))
    const exists = at === '~' || tree.has(at)
    const repo = [...tree.entries()].find(([p, r]) => r && (at === p || at.startsWith(`${p}/`)))?.[0] ?? null
    const entries = kids.map(entry).sort((a, b) => Number(b.repo) - Number(a.repo) || a.name.localeCompare(b.name))
    return {
      path: at,
      exists,
      dir: exists,
      repo,
      added: (repo && added.has(repo)) || undefined,
      entries,
      likely: at === '~' ? [...tree.entries()].filter(([p, r]) => r && !added.has(p)).map(([p]) => entry(p)) : undefined,
    }
  }

  async addSpace(req: AddSpace): Promise<{ place: string }> {
    const tree = this.folderTree[req.machine]
    if (!tree) throw new Error(`Can't reach ${req.machine} right now.`)
    const at = demoPath(req.path)
    if (at === '~') throw new Error('Pick or name a folder inside your home, not home itself.')
    const info = await this.folders(req.machine, at)
    if (!info.repo && !req.create) throw new Error(`${at} is not a git repository`)
    if (req.create) {
      const parts = at.split('/')
      for (let i = 2; i <= parts.length; i++) if (!tree.has(parts.slice(0, i).join('/'))) tree.set(parts.slice(0, i).join('/'), false)
      tree.set(at, true)
    }
    const name = (req.name ?? '').trim() || slugify((info.repo ?? at).split('/').pop()!)
    const bad = nameProblem(
      name,
      this.places.filter((p) => p.machine === req.machine).map((p) => p.name),
    )
    if (bad) throw new Error(bad)
    const id = `p:${req.machine}:${name}`
    // the snapshot sorts it among its machine's others
    this.places = [...this.places, { id, name, machine: req.machine, level: 2, status: 'idle', mode: 'regular', chat: id, githubRemote: false }]
    this.addedAt[id] = info.repo ?? at
    this.chats[id] = { key: id, cli: 'Claude Code', messages: [], controls: CLAUDE_CONTROLS() }
    this.emit('snapshot')
    return { place: id }
  }

  /* ---------- reading ---------- */

  /** Everything waiting on the human, as the Needs you view lists it: oldest first, each once. */
  private needs(): Need[] {
    const out: Need[] = []
    const cards = (key: string) => [...new Set((this.chats[key]?.messages ?? []).flatMap((m) => (m.question && m.question.sent === undefined ? [m] : [])))]
    for (const p of this.places) for (const m of cards(p.chat)) out.push({ id: m.question!.id, chat: p.chat, place: p.id, at: m.at ?? 0, question: m.question! })
    for (const t of this.tasks.filter((t) => t.status === 'need' && !t.archived)) {
      const key = t.agent?.chat ?? `${t.id}/Agent`
      const open = cards(key)
      if (open.length) for (const m of open) out.push({ id: m.question!.id, chat: key, place: t.place, task: t.id, at: m.at ?? 0, question: m.question! })
      else out.push({ id: 'attention', chat: key, place: t.place, task: t.id, at: 0, text: t.sub || 'Waiting for you' })
    }
    return out.sort((a, b) => a.at - b.at)
  }

  snapshot(): Snapshot {
    return {
      name: 'Shepherdr',
      host: D.DEMO_HOST,
      ...sortPlaces(
        this.places.map((p) => ({ ...p, ...(this.runNow(p) ? { runNow: this.runNow(p) } : {}), ...(this.chats[p.chat]?.restart ? { restart: true } : {}) })),
        this.machines,
        this.order,
        this.groups,
      ),
      tasks: this.tasks.map((t) => {
        const rating = this.evals.ratingOf(t.id)
        if (t.status === 'done') return rating ? { ...t, rating } : t
        const usage = this.usage.chatUsage(`${t.id}/Agent`)
        return {
          ...t,
          ...(usage.calls ? { usage } : {}),
          ...(rating ? { rating } : {}),
          browser: this.browsers?.status() ?? { ready: false, hint: 'The demo has no browser: start it with SHEPHERDR_DEMO_BROWSER=1.' },
        }
      }),
      automations: this.automations,
      artifacts: this.artifacts,
      asks: this.asks,
      needs: this.needs(),
      attentionRequests: this.needs().reduce<Record<string, string[]>>((out, n) => ({ ...out, [n.chat]: [...(out[n.chat] ?? []), n.id] }), {}),
      last: this.last(),
      read: this.read,
      settings: secretPages([...this.sections, ...Object.entries(this.bases).map(([id, base]) => repositorySection(id, id.split(':')[1], base))], this.vault.names()),
      demo: true,
      user: 'Elias',
    }
  }

  /** when each coordinator's chat last had something from it or Shepherdr (tasks' chats count for nothing here; a
   *  wake's quiet line says nothing to read, so it marks nothing unread, as live's newest does not) */
  private last() {
    const out: Record<string, number> = {}
    for (const c of Object.values(this.chats)) {
      if (c.key.includes('/')) continue
      const at = c.messages.findLast((m) => m.who === 'agent' && !m.pilot)?.at
      if (at) out[c.key] = at
    }
    return out
  }

  /** the spaces a space's lists show: its own; a home space's machine's; the main machine's every one */
  private subtree(id: string) {
    const p = this.places.find((x) => x.id === id)
    return this.places.filter((x) => x.id === id || p?.level === 0 || (p?.level === 1 && x.machine === p.machine)).map((x) => x.id)
  }

  /** Autopilot's Run now, as the place shows it: one of this machine's on Autopilot, ready or already waking (another
   *  machine's wakes its own, as live's does) */
  private runNow(p: Place): Place['runNow'] {
    if (p.mode !== 'autopilot' || p.machine !== D.DEMO_HOST || p.unreachableSince || this.pluginsOff.includes('autopilot')) return undefined
    return this.waking[p.id] ? 'waking' : 'ready'
  }

  private placeStatus(p: Place): Place['status'] {
    if (p.unreachableSince) return 'off'
    const sub = this.subtree(p.id)
    const ts = this.tasks.filter((t) => sub.includes(t.place) && !t.archived)
    if (ts.some((t) => t.status === 'need') || sub.some((x) => this.asks[x])) return 'need'
    if (ts.some((t) => t.status === 'ready')) return 'ready'
    if (ts.some((t) => t.status === 'work' || t.status === 'merging')) return 'work'
    return 'idle'
  }

  chat(key: string) {
    // an agent nobody has written to yet still has a chat: an empty one
    if (!this.chats[key] && key.includes('/')) this.chats[key] = { key, cli: this.cliOf(key), messages: [], controls: this.cliOf(key) === 'Claude Code' ? CLAUDE_CONTROLS() : OTHER_CONTROLS() }
    const c = this.chats[key]
    // what its CLI holds in its own queue, as the live one says: a chat at work takes a message at its next step
    const queued = c?.working ? (this.queue.get(key) ?? []).map((x) => x.cid) : []
    if (c) c.queued = queued.length ? queued : undefined
    return c
  }

  private cliOf(key: string) {
    return this.task(key.split('/')[0])?.agent?.cli ?? 'Claude Code'
  }

  /** a chat's agent started again on this CLI, model and effort, as the live one does: the card, and what it runs on */
  private restartOn(key: string, to: { kind?: string; model?: string; effort?: string }): { ok: boolean; error?: string; on?: string } {
    const c = this.chat(key)
    if (!c) return { ok: false, error: 'No such chat.' }
    const kind = to.kind ?? (c.restart ? kindOf(c.restart.want) : undefined) ?? kindOf(c.cli) ?? 'claude'
    const problem = harnessProblem({ kind, model: to.model, effort: to.effort })
    if (problem) return { ok: false, error: problem }
    const words = harnessWords({ kind, model: to.model, effort: to.effort })
    if (to.model) this.picks = withRecent(this.picks, pickKey(kind, to.model))
    c.agent = { kind, model: to.model, effort: to.effort }
    c.cli = CLI_NAME[kind] ?? kind
    c.restart = undefined
    c.messages.push(cardMessage({ id: `restart-${id()}`, restart: true, text: `Restarted on ${words}` }, Date.now() + seq))
    this.emit('chat', key)
    return { ok: true, on: words }
  }

  private art(aid: string) {
    return this.artifacts.find((a) => a.id === aid)
  }

  async artifact(aid: string, v?: number) {
    const a = this.art(aid)
    const ver = a?.versions.find((x) => x.n === (v ?? a.v))
    const html = ver && ARTIFACT_HTML[aid]?.[ver.html]
    if (!a || !ver || !html) return undefined
    // its data: the newest at or before that version
    const data = Object.entries(ARTIFACT_DATA[aid] ?? {})
      .filter(([n]) => Number(n) <= ver.n)
      .pop()?.[1]
    const sent = this.artifactSent[aid]?.html === ver.html ? this.artifactSent[aid].text : undefined
    return { html, data, sent }
  }

  async artifactThumb(aid: string, dark: boolean) {
    return this.art(aid) ? thumb(aid, dark) : null
  }

  watch(_chats: string[], terms: string[]) {
    for (const k of terms) this.emit('terminal', k, this.screen(k))
  }

  async upload(chat: string, name: string, data: Uint8Array) {
    const path = `~/inbox/${Date.now().toString(36)}-${name.replace(/[^a-zA-Z0-9_. -]+/g, '_')}`
    const blob = new Blob([new Uint8Array(data)])
    this.files[path] = () => blob
    this.uploaded.add(`${chat}\n${path}`)
    return path
  }

  /** Talk to type writes nothing down here: the demo has no whisper. It answers with words to look at, so the box and
   *  the screen can be reviewed without a microphone or a model. */
  async dictate(audio: Blob) {
    if (audio.size > DICTATE_CAP) throw new Error(DICTATE_TOO_LONG)
    return 'This is what talking to type wrote down.'
  }

  async attachment(chat: string, path: string) {
    // one attached in this chat, or uploaded for it and still waiting in the message box
    if (!this.uploaded.has(`${chat}\n${path}`) && !this.chats[chat]?.messages.some((m) => m.file?.path === path)) return null
    return this.files[path]?.() ?? null
  }

  /** a tile's small copy of a picture, or a video's still: the demo has no ffmpeg, so a picture is its own thumbnail and
   *  a video's still is kept beside it (a file named for it, as the machine would keep one) */
  async media(chat: string, path: string, want: 'thumb' | 'poster') {
    if (!(await this.attachment(chat, path))) return null
    if (want === 'poster') return this.files[`${path}.poster.jpg`]?.() ?? null
    return this.files[path]?.() ?? null
  }

  /* ---------- helpers ---------- */

  private task(tid: string) {
    return this.tasks.find((t) => t.id === tid)
  }

  private push(key: string, ...msgs: Omit<Message, 'id'>[]) {
    const c = (this.chats[key] ??= { key, cli: 'Claude Code', messages: [], controls: CLAUDE_CONTROLS() })
    // what is sent together shares its time, as in a live chat: the pictures in it sit side by side
    const at = Date.now() + seq
    // an artifact sent with words is a message of its own, as in a live chat
    for (const m of msgs) c.messages.push(...apart([{ id: id(), at, ...m }]))
    this.emit('chat', key)
    // something new from its agent: unread where it isn't on screen
    if (msgs.some((m) => m.who === 'agent')) this.emit('snapshot')
  }

  private setTask(tid: string, status: TaskStatus, sub: string) {
    const t = this.task(tid)
    if (!t) return
    // done: a small card says so in its project's chat
    if (status === 'done' && t.status !== 'done') {
      const card: UpdateCard = { id: `card-${t.id}-done`, task: t.id, status, text: 'is merged', pr: t.pr }
      ;(this.chats[t.place]?.messages ?? []).push(cardMessage(card, Date.now() + seq))
      this.emit('chat', t.place)
    }
    // done: it finished now, so it tops its Done group
    if (status === 'done' && t.status !== 'done') Object.assign(t, { doneAt: Date.now(), age: 'now' })
    if (status !== 'done') t.doneAt = undefined
    t.status = status
    t.sub = sub
    t.state = D.STATE_LABEL[status]
    if (t.agent) t.agent = { ...t.agent, status }
    // what its agent reported: frozen while it waits on you, gone once the job is done
    if (t.report) t.report = status === 'work' || status === 'need' ? { ...t.report, paused: status === 'need' || undefined } : undefined
    this.emit('snapshot')
  }

  /** an agent on its CLI's own menu, or a machine out of reach: what you send waits (a busy agent takes it at once) */
  private held(key: string) {
    const place = this.places.find((p) => p.chat === key)
    if (place) return !!place.unreachableSince
    const g = this.task(key.split('/')[0])?.agent
    return g?.status === 'need' && !!this.chats[key]?.messages.some((m) => m.question?.asks && m.question.sent === undefined)
  }

  /** what a chat's CLI holds in its own queue: taken at its next step (a moment here) unless Send now takes it first */
  private queue = new Map<string, { cid: string; go: () => void; timer: ReturnType<typeof setTimeout> }[]>()

  /** how long a CLI's next step takes to reach what it queued (a test keeps it longer than its own waiting) */
  queueMs = 2500

  /** an agent at work holds what you send in its own queue, as a CLI does */
  private queued(key: string, cid: string, go: () => void) {
    const item = { cid, go, timer: setTimeout(() => this.take(key, cid), this.queueMs) }
    this.queue.set(key, [...(this.queue.get(key) ?? []), item])
    this.emit('chat', key)
  }

  /** taken out of its CLI's queue: by its next step, or by Send now (the oldest when it names none); false when nothing
   *  of that id waits there */
  private take(key: string, cid?: string) {
    const list = this.queue.get(key) ?? []
    const i = cid ? list.findIndex((x) => x.cid === cid) : 0
    if (i < 0 || !list.length) return false
    const [item] = list.splice(i, 1)
    clearTimeout(item.timer)
    if (list.length) this.queue.set(key, list)
    else this.queue.delete(key)
    item.go()
    this.emit('chat', key)
    return true
  }

  /** a Claude Code pane 100 cells wide, as herdr reads it: full-width rulers, lines that never pass the edge */
  private screen(key: string): TermScreen {
    const cols = 100
    const c = this.chats[key]
    const you = c?.messages.filter((m) => m.who === 'you').at(-1)
    const ag = c?.messages.filter((m) => m.who === 'agent' && m.text).at(-1)
    const task = key.includes('/')
    const [tid, role] = key.split('/')
    const name = task ? `${tid} ${role.toLowerCase()}` : (this.places.find((p) => p.chat === key)?.name ?? key)
    const d = (s: string) => `\x1b[38;5;243m${s}\x1b[0m`
    const g = (s: string) => `\x1b[38;2;61;214;140m${s}\x1b[0m`
    const y = (s: string) => `\x1b[38;2;245;181;68m${s}\x1b[0m`
    const plain = (s = '') =>
      s
        .replace(/```[\s\S]*?```/g, '')
        .replace(/[`*]/g, '')
        .replace(/\n+/g, ' ')
        .trim()
    // a long line goes on at the next row, as the terminal wraps it
    const wrap = (first: string, text: string) => {
      const rows: string[] = []
      for (let rest = text, lead = first; rest; lead = '  ') {
        rows.push(lead + rest.slice(0, cols - 2))
        rest = rest.slice(cols - 2)
      }
      return rows
    }
    const rule = d('─'.repeat(cols))
    const lines = [
      d(`✻ ${name} · ${c?.cli ?? 'Claude Code'} · herdr pane`),
      '',
      ...wrap(`${d('>')} `, you?.text ?? '(waiting for you)'),
      '',
      `${g('●')} Read ${task ? 'src/webhooks/verify.ts (84 lines)' : 'board state (6 agents)'}`,
      `${g('●')} Bash ${task ? 'npm test' : 'herdr agent list'}`,
      `  ${d(`⎿ ${task ? '42 passed' : '2 need you · 3 working'}`)}`,
      ...wrap(`${g('●')} `, plain(ag?.text)),
      '',
      rule,
      `${y('>')} ${this.termInput[key] ?? ''}\x1b[7m \x1b[0m`,
      rule,
      `  ${d('⏵⏵ bypass permissions on (shift+tab to cycle)')}`,
    ]
    return { ansi: lines.join('\n'), cols, rows: 30 }
  }

  /* ---------- acting ---------- */

  browser(task: string, out: { send(d: string): void; close(): void; buffered?(): number }) {
    if (!this.browsers) {
      out.send(JSON.stringify({ type: 'error', message: 'The demo has no browser.' }))
      out.close()
      return { message() {}, end() {} }
    }
    return this.browsers.attach(task, out)
  }

  /** this machine's levels, as the live one reads them: its Everywhere, machine and spaces (home included) */
  private matrixSpaces() {
    return this.places.filter((p) => p.machine === D.DEMO_HOST).map((p) => ({ key: p.id.split(':')[2]!, name: p.name }))
  }

  /** Settings → Models → Ranking as the live source reads it, over the demo's own finished tasks: no external benchmark,
   *  since a file of the host's has no place in a fictional world */
  private modelRanking(query: RankingQuery = {}): ModelRanking {
    const settings = this.stores[D.DEMO_HOST]
    if (!settings) throw new Error('The demo has no settings for its own machine.')
    return computeModelRanking({
      now: Date.now(),
      query,
      tasks: this.evals.allTasks(),
      customWeights: this.evals.customWeights(),
      runOuts: this.usage.runOuts(() => true),
      settings,
      host: D.DEMO_HOST,
      spaces: this.matrixSpaces(),
    })
  }

  /** the summary as the live source reads it, over the demo's own tasks: the working ones are its live agents, and what
   *  they run on is what counts toward models.maxAtOnce; `providers` show even with nothing else */
  /** what Models → Available models reads, over the demo's world: its settings, and the model each working task runs on */
  private availableInput() {
    return { settings: this.stores[D.DEMO_HOST], host: D.DEMO_HOST, spaces: this.matrixSpaces(), running: this.runsNow().map((r) => r.key) }
  }

  /** the summary as the live source builds it: a provider a cap entry names shows even with nothing else, and so does a capped model
   *  (entryPatterns), where the menus filter it out and nothing uses it yet */
  private summaryNow() {
    const spaces = this.matrixSpaces()
    const patterns = entryPatterns(
      this.stores[D.DEMO_HOST],
      spaces.map((x) => x.key),
    )
    const rows = modelsMatrix(this.stores[D.DEMO_HOST], { host: D.DEMO_HOST, name: D.DEMO_HOST }, spaces).rows.map((r) => r.id)
    const agents: LiveAgent[] = this.tasks.filter((t) => t.status === 'work').map((t) => ({ key: `${t.id}/Agent`, kind: kindOf(t.agent?.cli ?? 'Claude Code') ?? 'claude', status: 'working' }))
    const tasks: TaskFact[] = this.tasks.map((t) => ({
      id: t.id,
      space: t.place.split(':')[2] ?? '~',
      status: t.archived ? 'archived' : t.status,
      ...(t.agent && !t.archived ? { agent: { kind: kindOf(t.agent.cli) ?? 'claude' } } : {}),
    }))
    const now = Date.now()
    return modelsSummary({
      now,
      settings: this.stores[D.DEMO_HOST],
      host: D.DEMO_HOST,
      spaces,
      rows,
      usage: this.usage,
      agents,
      tasks,
      watch: [],
      quota: demoQuota(this.usage, now),
      runs: this.runsNow(),
      held: this.heldNow().held.length,
      providers: patterns.map(providerOf),
      capped: patterns,
      quotaHold: (key, spaceKey) => this.quotaAt(key, { space: spaceKey }),
      quotaLast: (spaceKey) => switchLastOf(this.stores[D.DEMO_HOST].get('quota.switchLast', spaceKey)),
    })
  }

  /** what holds the demo's tasks now (a fixture of the demo, D.heldFor), with its spaces' working tasks: the Limits & usage tab
   *  counts them per space, the Queue tab lists them and the summary counts them for the Queue tab's number */
  private heldNow() {
    const s = this.stores[D.DEMO_HOST]
    const working = this.tasks.filter((t) => t.status === 'work')
    const workingIn = Object.fromEntries(this.matrixSpaces().map((x) => [x.key, working.filter((t) => t.place.split(':')[2] === x.key).length]))
    const none: { held: HeldFact[]; advisor: { chat: string; task?: string; words: string }[]; reviews: { task: string; space: string; words: string }[] } = { held: [], advisor: [], reviews: [] }
    const facts = this.waitingEmpty ? none : D.heldFor(s, workingIn, this.quotaHeld())
    // a held task that has a priority above normal says it on its row (the live engine's held facts carry it)
    const held = facts.held.map((h) => {
      const level = raisedLevelOf(this.tasks.find((t) => t.id === h.id)?.priorityLevel)
      return level ? { ...h, level } : h
    })
    return { ...facts, held, workingIn, working: working.length }
  }

  /** the demo's one task held for the quota switch: gtm's GTM-23, whose chain is OpenCode on OpenCode Go alone, while gtm waits for the refill
   *  (quota.switchLast) and OpenCode Go's estimate is at gtm's switch point */
  private quotaHeld() {
    const hold = this.quotaAt('opencode.opencode-go/glm-5.3-flash', { space: 'gtm' })
    if (!hold || switchLastOf(this.stores[D.DEMO_HOST].get('quota.switchLast', 'gtm')) !== 'wait') return undefined
    const blocked = { harness: null, why: 'quota' as const, name: hold.provider, quota: hold }
    return { name: patternName(hold.provider), words: `${quotaWords(hold)}${untilWords(hold)}`, short: waitShort([blocked]) }
  }

  /** the quota switch's hold on a model key at a level of the demo's settings (usage.ts demoQuotaHold) */
  private quotaAt(key: string, level: Level) {
    const s = this.stores[D.DEMO_HOST]
    return demoQuotaHold(s, this.usage, demoQuota(this.usage), key, level, s.get('time.zone') || D.DEMO_ZONE)
  }

  /** this machine's settings and the levels of its table, as the two writes that reach several levels read them */
  private chainSite() {
    return { settings: this.stores[D.DEMO_HOST], machine: { host: D.DEMO_HOST, name: D.DEMO_HOST }, spaces: this.matrixSpaces() }
  }

  /** a plan's writes, in one write on this machine's settings; Everywhere's go to every machine's, as a write at Everywhere does */
  private writeAcross(moves: { key: string; value: string | null; level: 'all' | 'machine' | { space: string } }[]) {
    const r = this.stores[D.DEMO_HOST].setMany(moves)
    if (!r.ok) return r
    for (const [host, st] of Object.entries(this.stores)) if (host !== D.DEMO_HOST) st.setMany(moves.filter((m) => m.level === 'all'))
    this.sections = D.settings(this.stores, this.checklists, this.pluginsOff)
    this.emit('snapshot')
    return r
  }

  /** whether a model key's provider is out now, and until when, as the demo's usage ledger has it */
  private outNow(key: string): { until?: string } | undefined {
    const now = Date.now()
    const st = this.usage.outOf(providerOf(key), now)
    return st.out ? (st.last?.resetAt !== undefined ? { until: clockWords(st.last.resetAt, now, this.stores[D.DEMO_HOST].zone()) } : {}) : undefined
  }

  /** what the restart sheet's rooms are read from (rooms.ts), as the live source has it: the demo's runs without the chat's
   *  own, its limits, its run-outs and its quota figures */
  private roomInput(space: string, except: string): RoomInput {
    const s = this.stores[D.DEMO_HOST]
    const now = Date.now()
    const quotas = new Map(this.summaryNow().providers.map((p) => [p.provider, p.quota]))
    return {
      space,
      runs: this.runsNow().filter((r) => r.id !== except),
      machine: s.maxAtOnce(),
      own: s.maxAtOnce(space),
      out: (key) => this.outNow(key),
      quota: (provider) => quotas.get(provider),
      alertAt: demoQuota(this.usage, now).alertAt,
      // a blocked model's Unblock in the sheet: the entry at 0, at its level, with the level's own text to write it with
      unblockAt: (key) => {
        const shown = this.places.find((p) => p.id === `p:${D.DEMO_HOST}:${space}`)?.name ?? space
        const entry = unblockOfEntry(s, shown, space, key)
        return entry ? { ...entry, caps: capsTextOf(s, this.matrixSpaces(), D.DEMO_HOST) } : undefined
      },
    }
  }

  /** what counts toward models.maxAtOnce now: each working task, on the model its CLI runs, in its space */
  private runsNow() {
    return this.tasks.filter((t) => t.status === 'work').map((t) => ({ key: keyOf(kindOf(t.agent?.cli ?? 'Claude Code') ?? 'claude'), space: t.place.split(':')[2]!, role: 'task' as const, id: t.id }))
  }

  /** Settings → Models → Limits & usage as the live source builds it, over the demo's world: its machine's numbers are the demo's health
   *  (D.HEALTH), what holds its tasks is a fixture of the demo (D.heldFor), and its settings are the demo's own */
  private limitsNow(period: UsagePeriod = { kind: 'all' }) {
    const s = this.stores[D.DEMO_HOST]
    const spaces = this.matrixSpaces()
    const matrix = modelsMatrix(s, { host: D.DEMO_HOST, name: D.DEMO_HOST }, spaces)
    const summary = this.summaryNow()
    const held = this.heldNow()
    const now = Date.now()
    // the Requests column's period, on the demo's own zone (Everywhere), inside the demo ledger's week
    const w = usageWindow(period, now, s.zone() || D.DEMO_ZONE)
    return limitsView({
      now,
      settings: s,
      host: D.DEMO_HOST,
      machineName: D.DEMO_HOST,
      matrix,
      summary,
      usage: this.usage,
      range: { period, words: periodWords(period, s.zone() || D.DEMO_ZONE, now), first: w.first, last: w.last, from: w.from, to: w.to },
      period: { from: w.from, to: w.to },
      runs: this.runsNow(),
      held: held.held,
      working: held.working,
      waitingOnYou: this.tasks.filter((t) => t.status === 'need').length,
      workingIn: held.workingIn,
      sample: D.demoSample(),
      herdr: true,
      known: knownOf(matrix, summary),
    })
  }

  /** Settings → Models → Queue as the live source builds it, over the demo's world: the held tasks are a fixture of the demo, and so is
   *  the rest of the line (D.queueFor), whose To do tasks are the demo's own */
  private queueNow() {
    const s = this.stores[D.DEMO_HOST]
    const matrix = modelsMatrix(s, { host: D.DEMO_HOST, name: D.DEMO_HOST }, this.matrixSpaces())
    const held = this.heldNow()
    return queueView({
      now: Date.now(),
      settings: s,
      host: D.DEMO_HOST,
      matrix,
      held: held.held,
      working: held.working,
      workingIn: held.workingIn,
      sample: D.demoSample(),
      herdr: true,
      advisor: held.advisor,
      reviews: held.reviews,
      queue: this.waitingEmpty ? { queued: [], scheduled: [], todo: [], merges: [] } : (this.queueOverride ?? D.queueFor(this.tasks, s)),
    })
  }

  /** what a profile reads and writes: this machine's settings (the demo's own store) and its spaces */
  private profileSite(): Site {
    return { settings: this.stores[D.DEMO_HOST], machine: { host: D.DEMO_HOST, name: D.DEMO_HOST }, spaces: this.matrixSpaces() }
  }

  async act(a: Action): Promise<unknown> {
    switch (a.type) {
      case 'send': {
        const at = Date.now()
        const waiting = this.held(a.chat) || undefined
        const waitsFor = waiting && a.chat.includes('/') ? ('menu' as const) : undefined
        const cid = a.cid
        const to = a.reply ? this.chats[a.chat]?.messages.find((x) => x.id === a.reply) : undefined
        const art = to && !to.text && !to.file && to.artifact ? this.art(to.artifact.id) : undefined
        const reply =
          to &&
          (art
            ? { id: to.id, who: to.who, text: artifactQuote(art.title, to.artifact!.v), artifact: true }
            : { id: to.id, who: to.who, text: to.text ? excerpt(to.text, 160) : (to.file?.name ?? ''), ...(to.text ? {} : { file: true }) })
        const files = (a.attachments ?? []).map((p, i) => ({
          who: 'you' as const,
          file: {
            name: p
              .split('/')
              .pop()!
              .replace(/^[a-z0-9]+-/, ''),
            path: p,
          },
          waiting,
          waitsFor,
          cid,
          reply: !i && !a.text ? reply : undefined,
        }))
        // your words answer the choice cards still open there, as in the real one (not a plan, nor the CLI's own question)
        for (const m of this.chats[a.chat]?.messages ?? []) {
          const q = m.question
          if (!q || q.asks || q.kind === 'Plan' || q.sent !== undefined) continue
          Object.assign(q, { sent: -1, said: a.text.trim() || undefined, via: 'chat' })
          for (const [pl, qid] of Object.entries(this.asks)) if (qid === q.id) delete this.asks[pl]
        }
        const said = [...(a.text ? [{ who: 'you' as const, text: a.text, waiting, waitsFor, cid, reply }] : []), ...files]
        // an agent at work holds what you send in its own queue, as its CLI does: Send now takes it at once, else its next
        // step does (a moment here). One that waits for a menu goes in by itself once the menu is answered
        const go = () => this.push(a.chat, ...said)
        if (waiting || !cid || !this.chats[a.chat]?.working) go()
        else this.queued(a.chat, cid, go)
        // a To do task's agent decides from your words: a go sets it to work, a change to its brief leaves it waiting
        const todo = this.task(a.chat.split('/')[0])
        // a queued task: any message is the go, it waits for nothing more
        if (todo?.status === 'queued')
          setTimeout(() => {
            todo.after = undefined
            this.push(a.chat, { who: 'agent', text: 'Starting now.' })
            this.setTask(todo.id, 'work', 'Reading the code')
          }, 800)
        if (todo?.status === 'todo')
          setTimeout(() => {
            const text = a.text ?? ''
            if (!/\b(go|start)\b/i.test(text) || /\b(don'?t|not yet|wait)\b/i.test(text)) return this.push(a.chat, { who: 'agent', text: 'Noted. I’ll keep waiting for your go.' })
            this.push(a.chat, { who: 'agent', text: 'On it.' })
            this.setTask(todo.id, 'work', 'Reading the code')
          }, 800)
        return { waiting: !!waiting, waitsFor, at }
      }
      case 'react': {
        const m = this.chats[a.chat]?.messages.find((x) => x.id === a.message)
        if (!m) return {}
        const rx = (m.reactions ??= [])
        const i = rx.findIndex((r) => r.emoji === a.emoji)
        const w = i >= 0 ? rx[i].by : undefined
        const next = w === 'me' ? undefined : w === 'them' ? 'both' : w === 'both' ? 'them' : 'me'
        if (i >= 0) rx.splice(i, 1)
        if (next) rx.splice(i >= 0 ? i : rx.length, 0, { emoji: a.emoji, by: next, pending: next !== 'them' && this.held(a.chat) ? true : undefined })
        this.emit('chat', a.chat)
        return {}
      }
      case 'answer':
        return this.answer(a)
      case 'secret': {
        const r = this.vault.set(a.level, a.name, a.value === null ? null : a.value.replace(/[\r\n]+$/, ''))
        if (!r.ok) return r
        // the card that asked for it says where it is kept, and the chat shows what you gave: its name
        const m = a.card && this.chats[a.card.chat]?.messages.find((x) => x.secret?.id === a.card!.id)
        if (a.card && m?.secret && a.value !== null) {
          const where = m.secret.levels.find((l) => l.id === a.level)?.label ?? a.level
          m.secret = { ...m.secret, saved: where }
          this.push(a.card.chat, { who: 'you', answered: 'Gave a secret', text: `${a.name}, for ${where}` })
          setTimeout(() => this.push(a.card!.chat, { who: 'agent', text: `Thanks: ${a.name} is in. Posting the release notes now.` }), 900)
        }
        this.emit('snapshot')
        return { ok: true }
      }
      case 'artifact-send':
      case 'artifact-say':
      case 'artifact-note': {
        const art = this.art(a.artifact)
        if (!art) return { ok: false, error: 'That artifact is gone.' }
        // its keeper: the agent's chat while it has a task, else the place's coordinator
        const key = Object.values(this.chats).find((c) => c.key.includes('/') && c.messages.some((m) => m.artifact?.id === art.id))?.key ?? art.place
        if (a.type === 'artifact-send') {
          this.artifactSent[art.id] = { html: art.versions[0].html, text: a.text }
          this.push(key, { who: 'you', answered: `Sent from "${art.title}"`, text: a.text })
        } else if (a.type === 'artifact-note') this.push(key, { who: 'you', text: `[note on ${a.target ? `${a.target} in "${art.title}"` : `"${art.title}"`}] ${a.note}` })
        else {
          this.push(key, { who: 'you', answered: `About "${art.title}"`, text: a.text })
          // the agent takes it and comes back with a new version, as a real one would
          setTimeout(() => this.push(key, { who: 'agent', text: 'On it.' }), 900)
          setTimeout(() => {
            const n = art.v + 1
            art.v = n
            art.at = Date.now()
            art.when = 'now'
            art.versions.unshift({ n, when: 'now', by: art.by, note: a.text.slice(0, 40), html: art.versions[0].html })
            const extra = ARTIFACT_DATA[art.id]
            if (extra) extra[n] = extra[n - 1]
            this.push(key, { who: 'agent', text: 'Done: the new version is in.', artifact: { id: art.id, v: n } })
            this.emit('snapshot')
          }, 3200)
        }
        return { to: art.keeper }
      }
      case 'browser-notes': {
        // as the live chat shows them: each element and its note
        this.push(a.chat, { who: 'you', text: [`Notes in the browser on ${shortUrl(a.url)}:`, ...a.notes.map((n, i) => `${i + 1}. ${n.pick.element}: ${n.comment}`)].join('\n') })
        return {}
      }
      case 'artifact-delete': {
        this.artifacts = this.artifacts.filter((x) => x.id !== a.artifact)
        this.emit('snapshot')
        return {}
      }
      case 'mode': {
        const p = this.places.find((x) => x.id === a.place)
        if (!p || p.mode === a.mode) return {}
        p.mode = a.mode
        // a small card in its chat marks when the mode began
        const chat = this.chats[p.chat]
        if (chat) {
          chat.messages.push(cardMessage(modeCard(`mode-${id()}`, a.mode), Date.now() + seq))
          this.emit('chat', p.chat)
        }
        this.emit('snapshot')
        return {}
      }
      case 'heartbeat': {
        // Autopilot's Run now: one wake at a time, and only while it is on. The demo's coordinator goes through its
        // checklist, finds nothing and says so in one quiet line, as a quiet night's wake does
        const p = this.places.find((x) => x.id === a.place)
        if (!p) return { ok: false, error: 'No such space.' }
        if (p.machine !== D.DEMO_HOST) return { ok: false, error: `${p.name} is on another machine: wake it there.` }
        if (p.mode !== 'autopilot') return { ok: false, error: `${p.name} is not on Autopilot: switch it on first.` }
        if (this.waking[p.id]) return { ok: false, error: `${p.name}'s coordinator is already waking: one wake at a time.` }
        this.waking[p.id] = true
        this.push(p.chat, { who: 'agent', pilot: pilotLine({ reason: 'run now', quiet: true, said: false }) })
        setTimeout(() => {
          delete this.waking[p.id]
          this.emit('snapshot')
        }, 1500)
        this.emit('snapshot')
        return { ok: true, queued: false }
      }
      case 'model':
      case 'effort':
        return { ok: false, error: 'Use the + menu agent controls and Restart to apply model or effort changes. Chat and work are preserved.' }
      case 'text':
        this.termInput[a.chat] = (this.termInput[a.chat] ?? '') + a.text
        this.emit('terminal', a.chat, this.screen(a.chat))
        return {}
      case 'keys': {
        for (const k of a.keys) {
          const now = this.termInput[a.chat] ?? ''
          if (k === 'backspace') this.termInput[a.chat] = now.slice(0, -1)
          else if (k === 'enter' && now.trim()) {
            this.termInput[a.chat] = ''
            this.push(a.chat, { who: 'you', text: now.trim() })
          } else if (k === 'ctrl+c' || k === 'esc') this.termInput[a.chat] = ''
        }
        this.emit('terminal', a.chat, this.screen(a.chat))
        return {}
      }
      case 'call': {
        if (a.on) setTimeout(() => this.push(a.chat, { who: 'you', text: 'Also ping me when CI is green.' }, { who: 'agent', text: 'Will do.' }), 1500)
        return {}
      }
      case 'automation': {
        const list = (this.automations[a.place] ??= [])
        const x = list.find((y) => y.name === a.name)
        if (!x) return { ok: false, error: `No automation “${a.name}” here` }
        if (a.op === 'remove') this.automations[a.place] = list.filter((y) => y !== x)
        else if (a.op === 'run') x.runs = [{ at: Date.now(), task: `GTM-${50 + x.runs.length}` }, ...x.runs]
        else {
          x.on = a.op === 'resume'
          x.next = x.on && x.time ? nextWords(x.time, D.DEMO_ZONE) : []
        }
        this.emit('snapshot')
        return { ok: true }
      }
      case 'setting': {
        if (a.key === 'space.base') {
          if (!a.place || !(a.place in this.bases) || !a.value?.trim() || /[\s~^:?*[\\]/.test(a.value)) return { ok: false, error: 'Choose a branch name.' }
          this.bases[a.place] = a.value
          this.emit('snapshot')
          return { ok: true }
        }
        // a plugin's switch: on at once here (a real install restarts with it)
        if (a.key.startsWith('plugin.')) {
          const name = a.key.slice('plugin.'.length)
          this.pluginsOff = a.value === 'off' ? [...this.pluginsOff.filter((n) => n !== name), name] : this.pluginsOff.filter((n) => n !== name)
          this.sections = D.settings(this.stores, this.checklists, this.pluginsOff)
          this.emit('snapshot')
          return { ok: true }
        }
        if (a.key === 'heartbeat.md') {
          if (!a.place) return { ok: false, error: 'No such space.' }
          this.checklists[a.place] = a.value ?? ''
          this.sections = D.settings(this.stores, this.checklists, this.pluginsOff)
          this.emit('snapshot')
          return { ok: true }
        }
        // set at its level, on its machine; Everywhere is every machine's
        const [kind, machine, space] = (a.place ?? 'all').split(':')
        const level = kind === 'p' ? { space } : kind === 'm' ? ('machine' as const) : ('all' as const)
        const on = kind === 'all' ? Object.values(this.stores) : [this.stores[machine as keyof typeof this.stores]].filter(Boolean)
        for (const st of on) {
          const r = st.set(a.key, a.value, level)
          if (!r.ok) return r
        }
        this.sections = D.settings(this.stores, this.checklists, this.pluginsOff)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'settings-at': {
        // Settings → Models' bulk writes, as the live server applies them: every value at one place as one write (setMany)
        const [kind, machine, space] = (a.place ?? 'all').split(':')
        const level = kind === 'p' ? { space } : kind === 'm' ? ('machine' as const) : ('all' as const)
        if (a.writes.some((w) => ownAction(w.key))) return { ok: false, error: 'That setting is written alone.' }
        const on = kind === 'all' ? Object.values(this.stores) : [this.stores[machine as keyof typeof this.stores]].filter(Boolean)
        for (const st of on) {
          const r = st.setMany(a.writes.map((w) => ({ key: w.key, value: w.value, level })))
          if (!r.ok) return r
        }
        this.sections = D.settings(this.stores, this.checklists, this.pluginsOff)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'space-order': {
        // a space's move up or down the queue in Settings → Models → Limits & usage → Spaces: every value it writes, as one write
        // (settings.ts setMany), so a move happens whole or not at all and two moves cannot interleave
        const moves = a.moves.flatMap((m) => {
          const [kind, , space] = m.place.split(':')
          return kind === 'p' && space && space !== '~' ? [{ key: 'space.priority', value: m.value, level: { space } as Level }] : []
        })
        if (!moves.length || moves.length !== a.moves.length) return { ok: false, error: 'A move names a space of this machine, and never the home space.' }
        const moved = this.stores[D.DEMO_HOST].setMany(moves)
        if (!moved.ok) return moved
        this.sections = D.settings(this.stores, this.checklists, this.pluginsOff)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'model-chain': {
        const [kind, machine, space] = (a.place ?? 'all').split(':')
        const level = kind === 'p' ? { space } : kind === 'm' ? ('machine' as const) : ('all' as const)
        const on = kind === 'all' ? Object.values(this.stores) : [this.stores[machine as keyof typeof this.stores]].filter(Boolean)
        for (const st of on) {
          const r = st.chainOp(a.role, a, level)
          if (!r.ok) return r
        }
        this.sections = D.settings(this.stores, this.checklists, this.pluginsOff)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'chain-default': {
        const r = chainDefault(this.chainSite(), a.role, a.place, a.reset, a.keep)
        if ('error' in r) return { ok: false, error: r.error }
        if (!a.apply) return { ok: true, plan: r.plan }
        const done = this.writeAcross(r.moves)
        return done.ok ? { ok: true, plan: r.plan } : { ok: false, error: done.error }
      }
      case 'models-replace': {
        const site = this.chainSite()
        if (!a.from || !a.to) return { ok: true, named: namedModels(site) }
        const r = replaceModel(site, a.from, a.to)
        if ('error' in r) return { ok: false, error: r.error, named: namedModels(site) }
        if (!a.apply) return { ok: true, named: namedModels(site), plan: r.plan }
        const done = this.writeAcross(r.moves)
        return done.ok ? { ok: true, named: namedModels(site), plan: r.plan } : { ok: false, error: done.error, named: namedModels(site) }
      }
      case 'models-matrix':
        // this machine's levels, as the live one reads them: its Everywhere, machine and spaces
        return modelsMatrix(this.stores[D.DEMO_HOST], { host: D.DEMO_HOST, name: D.DEMO_HOST }, this.matrixSpaces(), {
          out: (key) => this.outNow(key),
          quota: (key, level) => this.quotaAt(key, level),
          ...(a.place ? { include: a.place } : {}),
          ...(a.priority ? { priority: true } : {}),
        })
      case 'models-summary':
        // the same inputs as the live one: a provider a cap entry names shows even with nothing else
        return this.summaryNow()
      case 'models-available':
        return availableView(this.availableInput())
      case 'models-move-blocked': {
        const plan = movePlan(this.availableInput())
        if (!a.apply) return { ok: true, move: plan }
        const r = applyMove(this.stores[D.DEMO_HOST], plan)
        if (!r.ok) return { ok: false, error: r.error }
        this.sections = D.settings(this.stores, this.checklists, this.pluginsOff)
        this.emit('snapshot')
        return { ok: true, move: plan }
      }
      case 'model-ranking':
        return this.modelRanking(a)
      case 'model-catalog':
        // the demo reads no CLI, so a refresh has nothing to read: the catalog it holds answers, with the demo's own tiers and tests
        return this.catalog.view(Date.now(), tierIn(this.stores[D.DEMO_HOST]), (e) => this.tests.get(e.key)?.result)
      case 'model-tests':
        // the queue never runs in the demo: its seeded results answer, with the queue off
        return testsView({ on: false, queue: [], records: this.tests.all(), label: (key) => this.catalog.entry(key)?.label ?? key, at: Date.now() })
      case 'model-test-run':
        return { ok: false, error: DEMO_NO_TEST }
      case 'model-policy':
        return this.policy.view(Date.now())
      case 'model-policy-apply':
      case 'model-policy-dismiss':
      case 'model-policy-undo':
        return policyAnswer(this.policy, a, Date.now())
      case 'ranking-weights': {
        const weights = this.evals.setCustomWeights(a.weights)
        this.emit('snapshot')
        return { ok: true, weights }
      }
      case 'task-rate': {
        if (!this.tasks.some((t) => t.id === a.id) && !this.evals.taskOf(a.id)) return { ok: false, error: 'No such task.' }
        const rating = this.evals.rateTask(a.id, a.vote ? { vote: a.vote, ...(a.tags?.length ? { tags: a.tags } : {}), ...(a.note ? { note: a.note } : {}), at: Date.now() } : null)
        this.emit('snapshot')
        return { ok: true, rating }
      }
      case 'limits-view':
        return this.limitsNow(periodOf(a.period) ?? { kind: 'all' })
      case 'queue-view':
        return this.queueNow()
      case 'quota-refresh':
        // the demo reads no quota: its figures are fictional, and no CLI or API is called from it
        return { ok: false, error: 'The demo reads no quota: its figures are made up.' }
      case 'profiles':
        return this.profiles.view()
      case 'profile-save': {
        const r = this.profiles.save(a.name, { limits: a.limits, force: a.force })
        if (r.ok) this.emit('snapshot')
        return r
      }
      case 'profile-preview':
        return this.profiles.preview(a.name)
      case 'profile-apply':
        return this.profiles.apply(a.name)
      case 'profile-undo':
        return this.profiles.undo()
      case 'profile-rename':
      case 'profile-delete': {
        const r = a.type === 'profile-rename' ? this.profiles.rename(a.name, a.to) : this.profiles.remove(a.name)
        if (r.ok) this.emit('snapshot')
        return r
      }
      case 'profile-schedule': {
        const r = a.id ? this.profileSchedules.edit(a.name, a.id, { rule: a.rule, waiting: a.waiting, on: a.on }) : this.profileSchedules.add(a.name, a.rule ?? '', { waiting: a.waiting, on: a.on })
        if (r.ok) this.emit('snapshot')
        return r
      }
      case 'profile-schedule-remove': {
        const r = this.profileSchedules.remove(a.name, a.id)
        if (r.ok) this.emit('snapshot')
        return r
      }
      case 'apply-to-waiting': {
        // as the live one, for this machine's spaces: the waiting tasks of the place (or of each space that doesn't set
        // the key itself) take what its Settings name now. A task agent's key: the CLI, which a demo task has one of, so
        // only that is compared. A reviewer's: the Reviewer line of its brief's Settings block is written again. A
        // backup's: the waiting tasks with backups of their own (ownBackups) take Settings', the rest read them (follow)
        const kind = waitingKind(a.key)
        if (!kind) return { ok: false, error: a.key.startsWith('advisor.') ? ADVISOR_AT_ONCE : `${a.key} is not a task agent or reviewer setting.` }
        const bySpace = a.place?.startsWith('p:')
        const spaces = this.places.filter((p) => (bySpace ? p.id === a.place : p.machine === D.DEMO_HOST))
        if (bySpace && !spaces.length) return { ok: false, error: 'No such space.' }
        const store = this.stores[D.DEMO_HOST]
        const WAITING = ['queued', 'todo', 'scheduled']
        const out = { changed: 0, same: 0, follow: 0, pinned: 0, running: 0, started: 0, kept: [] as string[], spaces: [] as { name: string; words: string; changed: number }[] }
        for (const p of spaces) {
          const name = p.id.split(':')[2]!
          const tasks = this.tasks.filter((t) => t.place === p.id && !t.archived && t.status !== 'done')
          if (!bySpace && store.pick(a.key, { space: name }).from === 'space') {
            if (tasks.some((t) => kind === 'reviewer' || WAITING.includes(t.status))) out.kept.push(p.name)
            continue
          }
          const on = kind === 'reviewer' ? store.harness('reviewer', name) : store.harness('task', name)
          let changed = 0
          const startedBefore = out.started
          for (const t of tasks) {
            const waiting = WAITING.includes(t.status)
            // a reviewer reaches the started tasks too (their next round), an agent only the waiting ones
            if (!waiting && kind !== 'reviewer') out.running++
            else if (kind === 'reviewer') {
              // a scheduled demo task has no brief yet: it follows Settings at its time
              if (t.status === 'scheduled') {
                out.follow++
                continue
              }
              const before = t.desc ?? ''
              const desc = rebriefReviewer(before, { id: t.id, reviewer: on, fallback: store.reviewerBackups(name), review: store.ways(name).review, by: store.setBy(name).reviewer })
              if (desc === before) out.same++
              else {
                if (waiting) changed++
                else out.started++
                if (!a.dry) t.desc = desc
              }
            } else if (kind === 'backup') {
              // a waiting task with backups of its own (ownBackups) takes Settings' now, and Apply drops its own; the rest
              // read Settings' when they start or fall back
              if (this.ownBackups.has(t.id)) {
                changed++
                if (!a.dry) this.ownBackups.delete(t.id)
              } else out.follow++
            } else if (!t.agent) out.follow++
            else if (t.agent.cli === CLI_NAME[on.kind]) out.same++
            else {
              changed++
              if (!a.dry) t.agent = { ...t.agent, cli: CLI_NAME[on.kind] }
            }
          }
          const started = out.started - startedBefore
          if (changed || started) out.spaces.push({ name: p.name, words: harnessWords(on), changed: changed + started })
          out.changed += changed
        }
        if (!a.dry && (out.changed || out.started)) this.emit('snapshot')
        return { ok: true, ...out }
      }
      case 'archive': {
        const t = this.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        t.archived = a.on ? Date.now() : undefined
        // archiving a working one stops its agent first
        if (a.on && t.status === 'work') Object.assign(t, { status: 'need', sub: 'Stopped', report: undefined })
        t.state = a.on ? 'Archived · just now' : D.STATE_LABEL[t.status]
        if (a.on) t.age = 'now'
        if (a.on) t.pinned = undefined
        this.emit('snapshot')
        return { ok: true }
      }
      case 'pin': {
        const t = this.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        t.pinned = a.on && !t.archived ? Date.now() : undefined
        this.emit('snapshot')
        return { ok: true }
      }
      case 'priority-info': {
        const t = this.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        const info: PriorityInfo = {
          level: priorityLevelOf(t.priorityLevel),
          log: this.priorityLogs[t.id] ?? [],
          moves: Object.fromEntries(
            RAISED_LEVELS.flatMap((level) => {
              // a raise to move, or the move a priority left waiting (the same priority again, with --now, takes it)
              const move = (t.priorityLevel === level && t.priorityMove) || priorityRank(level) > priorityRank(priorityLevelOf(t.priorityLevel)) ? D.demoPriorityMove(t, level) : undefined
              return move ? [[level, move]] : []
            }),
          ),
          ...(t.priorityMove ? { waiting: t.priorityMove } : {}),
        }
        return { ok: true, ...info }
      }
      case 'priority-level': {
        // as the live source: JSON nothing has checked, so a level that is none of the three is refused first
        if (!isPriorityLevel(a.level)) return { ok: false, error: NOT_A_PRIORITY }
        const t = this.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        if (t.status === 'done') return { ok: false, error: `${t.id} is Done already.` }
        const from = priorityLevelOf(t.priorityLevel)
        const raised = raisedLevelOf(a.level)
        const move = raised && (from === a.level ? t.priorityMove && D.demoPriorityMove(t, raised) : priorityRank(a.level) > priorityRank(from) ? D.demoPriorityMove(t, raised) : undefined)
        if (from === a.level && !(a.now && move)) return { ok: true, said: `${t.id}'s priority is ${a.level} already.${t.priorityMove ? ` ${t.priorityMove}` : ''}` }
        if (from !== a.level) {
          if (raised) t.priorityLevel = raised
          else delete t.priorityLevel
          const why = typeof a.why === 'string' ? a.why.replace(/\s+/g, ' ').trim() : ''
          this.priorityLogs[t.id] = [...(this.priorityLogs[t.id] ?? []), { at: Date.now(), by: 'the human', from, to: a.level, ...(why ? { why } : {}) }].slice(-20)
          // a move the earlier priority left waiting is over; a raise onto another chain leaves its own
          t.priorityMove = undefined
        }
        const words = raised ? D.demoMoveWords(t.status, raised) : undefined
        let said = `${t.id}'s priority is ${a.level} now (it was ${from}).`
        if (move && raised && a.now) {
          // moved at once: the agent is on the chain's primary, and nothing waits
          t.priorityMove = undefined
          t.agent = t.agent && { ...t.agent, cli: 'Claude Code', run: undefined }
          t.on = 'Claude Code'
          said += ` Moved now to ${move.to}, its ${a.level} priority's models: ${move.cost.join('; ')}.`
        } else if (move && words) {
          t.priorityMove = words
          said += ` Its agent moves to ${move.to}, its ${a.level} priority's models, ${move.waits}.`
        } else {
          said += raised && !['work', 'need', 'ready', 'merging'].includes(t.status) ? ` It will run on its ${a.level} priority's models.` : ' Its agent stays on what it runs on.'
        }
        this.emit('snapshot')
        return { ok: true, said }
      }
      case 'restart-info': {
        const c = this.chat(a.chat)
        const t = this.task(a.chat.split('/')[0])
        const on = kindOf(c?.cli ?? '') ?? 'claude'
        const want = c?.restart ? (kindOf(c.restart.want) ?? on) : on
        const clis = restartClis(['claude', ...accountIds(), 'codex', 'pi', 'opencode', 'agy'], (kind) => picksIn(this.picks, kind))
        // its space's key, as the demo's runs name it (p:<machine>:<space>)
        const space = (t?.place ?? a.chat).split(':')[2] ?? '~'
        // a task that waits to start: Start with…'s pick, else what its chat's agent runs on (as the live one's go)
        const starts = t && ['queued', 'todo', 'scheduled'].includes(t.status) ? (this.workers.get(t.id) ?? c?.agent ?? { kind: on }) : undefined
        return {
          ok: true,
          info: {
            role: a.chat.includes('/') ? 'task' : 'coordinator',
            space: this.places.find((p) => p.id === (t?.place ?? a.chat))?.name,
            on: c?.agent ?? { kind: on },
            onWords: harnessWords(c?.agent ?? { kind: on }),
            want: { kind: want },
            ...(starts ? { starts } : {}),
            clis: withRooms(clis, this.roomInput(space, t?.id ?? a.chat)),
            working: t?.status === 'work',
            live: !c?.working && t?.status !== 'work' && liveOK(on),
          },
        }
      }
      case 'start-with': {
        // Start with…: the worker a waiting task starts on, for it alone; it stays in line (as the live one's setWorker)
        const t = this.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        if (!['queued', 'todo', 'scheduled'].includes(t.status)) return { ok: false, error: `${t.id} isn't waiting to start: Restart agent… changes what it runs on` }
        const kind = kindOf(a.kind)
        if (!kind) return { ok: false, error: `No CLI called ${a.kind}.` }
        const on = { kind, ...(a.model ? { model: a.model } : {}), ...(a.effort ? { effort: a.effort } : {}) }
        const problem = harnessProblem(on)
        if (problem) return { ok: false, error: problem }
        this.workers.set(t.id, on)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'model-pin': {
        const kind = kindOf(a.kind)
        if (!kind) return { ok: false, error: `No CLI called ${a.kind}.` }
        const m = findModel(kind, a.model)
        if (!m) return { ok: false, error: `${CLI_NAME[kind] ?? kind} has no model ${a.model}.` }
        this.picks = withPin(this.picks, pickKey(kind, m.id), !!a.on)
        return { ok: true, ...picksIn(this.picks, kind) }
      }
      case 'live-switch': {
        // the demo's CLI is a stand-in: it reports the new model in its chat, with no restart card, where a real one
        // types the command and reads its own log (server/live/live-switch.ts). A CLI with no switch still restarts.
        const c = this.chat(a.chat)
        if (!c) return { ok: false, error: 'No such chat.' }
        const kind = kindOf(a.kind)
        if (!kind) return { ok: false, error: `No CLI called ${a.kind}.` }
        const problem = harnessProblem({ kind, model: a.model, effort: a.effort })
        if (problem) return { ok: false, error: problem }
        if (!liveOK(kind) || !liveOK(kindOf(c.cli) ?? '')) return { ...this.restartOn(a.chat, { kind, model: a.model, effort: a.effort }), live: false }
        const model = a.model || undefined
        const effort = a.effort || undefined
        c.agent = { kind, ...(model ? { model } : {}), ...(effort ? { effort } : {}), runtime: { ...(model ? { model } : {}), ...(effort ? { effort } : {}), source: 'session', at: Date.now() } }
        c.cli = CLI_NAME[kind] ?? kind
        if (model) this.picks = withRecent(this.picks, pickKey(kind, model))
        this.emit('chat', a.chat)
        return { ok: true, on: harnessWords({ kind, model, effort }), live: true }
      }
      case 'restart':
        return this.restartOn(a.chat, { kind: a.kind, model: a.model, effort: a.effort })
      case 'restart-all': {
        // this machine's own places only: another machine's coordinator is its own machine's to restart
        const rows: RestartAllRow[] = []
        for (const p of this.places.filter((x) => x.machine === D.DEMO_HOST)) {
          const c = this.chat(p.chat)
          if (!c?.restart) {
            rows.push({ name: p.name, state: 'same', on: harnessWords(c?.agent ?? { kind: kindOf(c?.cli ?? '') ?? 'claude' }) })
            continue
          }
          const interrupted = !!c.working
          const r = this.restartOn(p.chat, { kind: kindOf(c.restart.want) ?? kindOf(c.cli) })
          if (!r.ok) rows.push({ name: p.name, state: 'failed', error: r.error ?? 'It could not be restarted.' })
          else rows.push({ name: p.name, state: 'restarted', on: r.on ?? '', ...(interrupted ? { interrupted } : {}) })
        }
        this.emit('snapshot')
        const others = [...new Set(this.places.filter((x) => x.machine !== D.DEMO_HOST).map((x) => x.machine))]
        const count = (state: RestartAllRow['state']) => rows.filter((r) => r.state === state).length
        const failures = rows.filter((r): r is Extract<RestartAllRow, { state: 'failed' }> => r.state === 'failed').map((r) => r.name)
        return { ok: true, out: restartAllWords(rows, others), restarted: count('restarted'), same: count('same'), failed: failures.length, failures }
      }
      case 'pause': {
        const t = this.task(a.chat.split('/')[0])
        if (!t || t.status !== 'work') return { ok: false, error: 'It isn’t working.' }
        Object.assign(t, { status: 'todo', sub: '', report: undefined, state: 'To do · paused just now' })
        this.emit('snapshot')
        return { ok: true }
      }
      case 'stop': {
        const t = this.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        if (t.status === 'done') return { ok: false, error: 'It is done already.' }
        Object.assign(t, { status: 'todo', sub: '', report: undefined, state: 'To do · stopped just now', agent: t.agent && { ...t.agent, status: 'todo', running: false } })
        this.emit('snapshot')
        return { ok: true }
      }
      case 'steer': {
        // as the live one: Claude Code takes the first message in its own queue now (its Ctrl+Enter), and only then
        const c = this.chat(a.chat)
        if (c?.working && c.agent?.kind === 'claude' && this.take(a.chat)) return { ok: true }
        return { ok: false, error: "It couldn't take it now." }
      }
      case 'close': {
        const t = this.task(a.chat.split('/')[0])
        if (!t || t.status === 'done') return { ok: false, error: 'It is done already.' }
        // a task at work or waiting holds work on its branch: asked about once, as the real one is
        if (!a.force && t.status !== 'todo' && t.status !== 'queued') return { ok: false, held: [`work on ${t.branch ?? 'its branch'} that main lacks`] }
        Object.assign(t, { status: 'done', sub: 'Nothing to merge', report: undefined, state: 'Done · nothing to merge · just now', age: 'now', doneAt: Date.now() })
        this.emit('snapshot')
        return { ok: true }
      }
      case 'space-remove': {
        const pr = this.places.find((p) => p.id === a.place)
        if (pr?.home) return { ok: false, error: `${pr.name} is ${pr.machine}'s home space: it can be renamed, not removed.` }
        if (!pr) return { ok: false, error: 'That space is gone already.' }
        const working = this.tasks.filter((t) => t.place === pr.id && !t.archived && t.status === 'work').map((t) => t.id)
        if (working.length) return { ok: false, error: `${working.join(', ')} ${working.length > 1 ? 'are' : 'is'} still working: pause or finish ${working.length > 1 ? 'them' : 'it'} first.` }
        // its tasks go with it (the live one keeps them, for when it is added again)
        this.places = this.places.filter((p) => p !== pr)
        this.tasks = this.tasks.filter((t) => t.place !== pr.id)
        delete this.addedAt[pr.id]
        this.emit('snapshot')
        return { ok: true }
      }
      case 'read': {
        for (const [k, at] of Object.entries(a.chats)) if (k !== '*' && at > (this.read[k] ?? 0)) this.read[k] = at
        this.emit('snapshot')
        return { ok: true }
      }
      case 'rename': {
        if (this.groups[a.id] || a.id === PINNED) {
          const emoji = a.emoji === undefined ? undefined : asEmoji(a.emoji)
          const bad = emoji === null ? 'One emoji at a time.' : renameSection(this.groups, a.id, a.name.replace(/\s+/g, ' ').trim(), emoji)
          if (bad) return { ok: false, error: bad }
          this.emit('snapshot')
          return { ok: true }
        }
        const m = this.machines.find((x) => x.id === a.id)
        const p = this.places.find((x) => x.id === a.id)
        const emoji = a.emoji === undefined ? undefined : asEmoji(a.emoji)
        if (emoji === null || (emoji !== undefined && !m)) return { ok: false, error: 'Only a machine takes an emoji, one at a time.' }
        if (m) {
          m.name = a.name.trim() || m.machine
          if (emoji) m.emoji = emoji
          else if (emoji === '') delete m.emoji
        } else if (!p) return { ok: false, error: 'Nothing to rename.' }
        else {
          const name = a.name.trim() || (p.home ? 'home' : p.id.split(':').at(-1)!)
          const bad = nameProblem(
            name,
            this.places.filter((x) => x.machine === p.machine && x !== p).map((x) => x.name),
          )
          if (bad) return { ok: false, error: bad }
          p.name = name
        }
        this.emit('snapshot')
        return { ok: true }
      }
      case 'order': {
        setOrder(this.order, a.under, a.ids)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'move': {
        const bad = moveSpace(this.order, this.groups, this.places, this.machines, a.id, a.to, a.before)
        if (bad) return { ok: false, error: bad }
        this.emit('snapshot')
        return { ok: true }
      }
      case 'section': {
        if (a.op === 'delete') deleteSection(this.groups, this.order, a.id)
        else {
          const name = a.name.replace(/\s+/g, ' ').trim()
          const emoji = a.emoji === undefined ? '' : asEmoji(a.emoji)
          const bad = emoji === null ? 'One emoji at a time.' : sectionProblem(this.groups, name, a.machine || undefined)
          if (bad) return { ok: false, error: bad }
          const id = newSection(this.groups, this.order, { name, ...(emoji ? { emoji } : {}), ...(a.machine ? { machine: a.machine } : {}) }, this.machines)
          this.emit('snapshot')
          return { ok: true, id }
        }
        this.emit('snapshot')
        return { ok: true }
      }
      case 'delete': {
        const t = this.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        // a task not finished holds work on its branch: refused once, as the real one is
        if (!a.force && t.status !== 'done') return { ok: false, held: [`work on ${t.branch ?? 'its branch'} that main lacks`] }
        this.tasks.splice(this.tasks.indexOf(t), 1)
        this.emit('snapshot')
        return { ok: true }
      }
    }
  }

  private answer(a: Extract<Action, { type: 'answer' }>) {
    const c = this.chats[a.chat]
    const msg = c?.messages.find((m) => m.question?.id === a.question)
    const q = msg?.question
    if (!c || !q) return { ok: false }
    if (q.sent !== undefined) return { ok: false, error: 'This card is answered already.' }
    if (q.noteRequiredFor !== undefined && a.choice === q.noteRequiredFor && !a.note) return { ok: false, error: 'A note is needed to send it back.' }
    q.sent = a.choice
    // its Dismiss: closed without an answer, and its agent hears the person declined it and carries on
    if (a.dismiss) {
      q.dismissed = true
      if (q.asks) c.messages = c.messages.filter((m) => m !== msg)
      const plan = q.kind === 'Plan'
      this.push(
        a.chat,
        { who: 'you', answered: `Dismissed “${q.title}”` },
        { who: 'agent', text: plan ? 'Understood: the plan isn’t approved, so I’ll say what I’ll do instead.' : 'Understood. I’ll use my own judgment and say what I assumed.' },
      )
      for (const [pl, qid] of Object.entries(this.asks)) if (qid === q.id) delete this.asks[pl]
      // the task carried on without an answer, as it does when you answer the card (a plan: not carried out)
      if (q.id === 'f5') this.setTask('LV-3', 'work', 'Carrying on with my own judgment')
      if (q.id === 'f6') this.setTask('GTM-16', 'work', 'Saying what to do instead')
      if (q.id === 'f7') this.setTask('LV-4', 'work', 'Carrying on with my own judgment')
      this.emit('snapshot')
      return { ok: true }
    }
    const label = a.other || q.choices[a.choice]?.label || ''
    if (q.asks) {
      // a CLI's own question: the card goes once answered, and what waited goes in after the answer
      c.messages = c.messages.filter((m) => m !== msg)
      const waiting = c.messages.filter((m) => m.waiting)
      c.messages = c.messages.filter((m) => !m.waiting)
      this.push(a.chat, { who: 'you', answered: `Answered “${q.title}”`, text: label, reactions: [{ emoji: '👍', by: 'them' }] }, { who: 'agent', text: D.REPLIES[q.id] ?? 'Thanks.' })
      void waiting
    } else {
      this.push(
        a.chat,
        { who: 'you', answered: `Answered “${q.title}”`, text: label + (a.note ? `\n${a.note}` : ''), reactions: [{ emoji: '👍', by: 'them' }] },
        { who: 'agent', text: D.REPLIES[q.id] ?? 'Thanks.' },
      )
    }
    for (const [pl, qid] of Object.entries(this.asks)) if (qid === q.id) delete this.asks[pl]
    if (q.id === 'f2') this.setTask('GTM-15', a.choice === 0 ? 'done' : 'ready', this.task('GTM-15')?.sub ?? '')
    if (q.id === 'f4') this.setTask('GTM-14', 'work', 'Carrying on')
    if (q.id === 'f5') this.setTask('LV-3', 'work', 'Writing the upload route')
    if (q.id === 'f6') this.setTask('GTM-16', 'work', a.choice === 0 ? 'Building it now' : 'Rewriting the plan')
    if (q.id === 'f7') this.setTask('LV-4', 'work', 'Building the devices list')
    this.emit('snapshot')
    return { ok: true }
  }
}
