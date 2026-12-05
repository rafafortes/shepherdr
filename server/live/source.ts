// The live source: herdr is the truth for agents and their states; the CLIs' own logs are the chats; Shepherdr keeps
// only what herdr can't tell it (spaces, tasks, modes, cards, settings). Assembled from the base plugins' parts.
import { execSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { INSTALL_AGE_MS, type InstallIO, installLines, staleInstalls, systemInstallIO } from '../../scripts/supervisor.ts'
import { TOOK_OVER, type TookOver } from '../../scripts/take-over.ts'
import { askText, BODY_MAX, clip, lastReply, NOTIFY_KEY, openCards, TITLE_MAX } from '../../shared/alerts.ts'
import { ADVISOR_AT_ONCE, waitingKind } from '../../shared/apply-waiting.ts'
import { coordinatorRequestIds } from '../../shared/attention.ts'
import { fileType } from '../../shared/files.ts'
import { stripControl } from '../../shared/keys.ts'
import { providerOfKey, unblockOfEntry } from '../../shared/model-caps.ts'
import { type ModelTestsView, POLICY_ADMIT_KEY, parseAdmit } from '../../shared/model-policy.ts'
import { matchesKey } from '../../shared/model-tiers.ts'
import { deleteSection, moveSpace, newSection, PINNED, renameSection, sectionProblem, sortPlaces } from '../../shared/order.ts'
import { firstInLine, isPriorityLevel, NOT_A_PRIORITY, type RaisedLevel, raisedLevelOf } from '../../shared/priority.ts'
import { levelKeyOf, levelPair } from '../../shared/priority-keys.ts'
import { MIN_PRIORITY_KEY } from '../../shared/kept-models.ts'
import {
  type Action,
  type ActivityAnswer,
  type ActivityAsk,
  type AddSpace,
  type Alert,
  type Artifact,
  asEmoji,
  type CardAsk,
  type CatalogEvent,
  type Chat,
  type Folders,
  type GateLogAsk,
  type GateLogView,
  type LimitsView,
  type Machine,
  type MatrixRole,
  type ModelRanking,
  type ModelsSummary,
  modeCard,
  NAME_MAX,
  type Need,
  nameProblem,
  type Peer,
  type Place,
  type Question,
  type QueueView,
  type RankingQuery,
  type Section,
  type Snapshot,
  slugify,
  type SummaryRange,
  type TaskStatus,
  type UpdateCard,
  type WorktreeAsk,
} from '../../shared/types.ts'
import { clockWords, span } from '../../shared/when.ts'
import { wrapPage } from '../frame.ts'
import { parseHosts } from '../hosts.ts'
import { has, PLUGIN_KEY, pluginSection, setPluginOn } from '../plugins.ts'
import { ROOT } from '../root.ts'
import { Emitter, type Overview, type Source, type SourceEvents } from '../source.ts'
import { HOME, home, readJson, writeJson } from '../store.ts'
import { type Advice, type AdviceQuestion, type AdviceRec, Advices, adviceWords, advisorPrompt, advisorWords, canAdvise, CONSULT, type ConsultRec, parseAdvice, runAdvisor } from './advisor.ts'
import { type AgentRecord, Agents, hidden, type Spec } from './agents.ts'
import { type Parsed, parseArgs } from './args.ts'
import { type ArtifactRec, Artifacts, browserChecker, type Checker } from './artifacts.ts'
import { type Automation, Automations, type Template } from './automations.ts'
import { agentEnv, BOX, boxHome, notifiesWith, run } from './box.ts'
import { type BrowserBridge, type BrowserClient, Browsers } from './browser.ts'
import { excerpt, type FromAgent, line, tag } from './chatlines.ts'
import { Chats, menuId, menuKeys, rememberReply } from './chats.ts'
import { accounts, applyAccountEnv, claudeConfigDirFor, isClaude } from './cli-accounts.ts'
import { type CliCommands, createCliCommands } from './cli-commands.ts'
import { HOME_NO_PLACE, statusLine } from './cli-shared.ts'
import { SECRET as COMMANDCODE_KEY, readCommandCode as readCommandCodeQuota } from './command-code-quota.ts'
import { followCommand, isCommand } from './commands.ts'
import { dictate as dictation } from './dictate.ts'
import { DISMISSED, dismissKind, dismissWords } from './dismiss.ts'
import { allBlocked, type Blocked, blockedOnly, blockedWords, canTakeOver, type Choice, quotaWords, type Run, untilWords, waitWhy, waitWords } from './engine/choose.ts'
import { age, askOf, type BackupPlan, backupHarness, capWords, checkTitle, Engine, ended, type HeldWhy, type Retune, type StartLine, type TaskRec, waitingLine } from './engine/engine.ts'
import { sh } from './engine/git.ts'
import { type BackfillAgent, type BackfillGate, type BackfillTask, EvalLedger } from './eval-ledger.ts'
import { cleanFlags, flagWords } from './flags.ts'
import { listFolders, makeRepo, resolveInHome } from './folders.ts'
import { type HealthEvent, type HealthKept, type Kind, levels, Monitor, memoryOver, meters, procLines, shortage, summary, swapPct, topProcs } from './health.ts'
import { Heartbeats, SKIPPED_LINE, Wakes, wakeProblem, wakesAnyway } from './heartbeat.ts'
import { herdr } from './herdr.ts'
import { chatDir } from './inbox.ts'
import { launchesAgents } from './launch-policy.ts'
import { entryPatterns, type HeldFact, knownOf, limitsView, queueView } from './limits-view.ts'
import { liveOK, type SwitchIO, switchLive } from './live-switch.ts'
import { Machines } from './machines.ts'
import { type Small, smaller } from './media.ts'
import * as task from './mfs.ts'
import { boxDir } from './mfs.ts'
import { Mirror } from './mirror.ts'
import { picksOf, pinModel, rememberModel } from './model-picks.ts'
import { computeModelRanking, readExternalBenchmark } from './model-ranking.ts'
import { type CliModels, excludedKey, findModel, modelsOf, noModelsKey, refresh, SCOPE_KEYS, SCOPED_CLIS } from './models.ts'
import { type CatalogNews, ModelCatalog, newsOf, tierIn } from './model-catalog.ts'
import { chainDefault, namedModels, replaceModel } from './model-chains.ts'
import { ModelPolicy, offView, POLICY_ON_MAIN, PolicyStore, policyAnswer, policyNewsWords, testsOn } from './model-policy-run.ts'
import { EXERCISE_VERSION, type ModelTest, runModelTest } from './model-test.ts'
import { limitWhy, ModelTests, NO_SUCH_MODEL, TEST_BUSY, TESTS_ON_MAIN, TESTS_PER_TICK, type TestRecord, testsView } from './model-tests.ts'
import { applyMove, availableView, movePlan } from './models-available.ts'
import { modelsMatrix } from './models-matrix.ts'
import { capsTextOf, configuredOf, keyOf, type LiveAgent, modelsSummary, patternName, providerWords, roleOfChat, type SummaryInput, type TaskFact } from './models-summary.ts'
import {
  endDeps,
  end as endOrphans,
  type Finding,
  newsLine as orphanNews,
  systemSource as orphanSystemSource,
  type Source as ProcessSource,
  proofPids,
  readRows as readOrphanRows,
  type ScanOpts,
  scanOpts,
  scan as scanOrphans,
} from './orphans.ts'
import { asMode, HOME_SPACE, HOST, NAME, Places, placeId, type Space } from './places.ts'
import { type Reading, readClaude } from './plan-limits.ts'
import { ProfileSchedules } from './profile-schedule.ts'
import { type Change, PROFILES_ON_MAIN, ProfileStore, Profiles, type Site, waitingPicks } from './profiles.ts'
import {
  type BackWhy,
  backupCardWords,
  backupKeptLine,
  coordinatorHandOverLine,
  coordinatorPrompt,
  type PriorityMove,
  privatePrompt,
  relaunchedLine,
  restartLine,
  resumedLine,
  wentBackCardWords,
} from './prompts.ts'
import { alertShare, Quotas } from './quotas.ts'
import { holdOf, switchLastOf, switchShare, type QuotaHold } from './quota-switch.ts'
import { claudeProjectDirs, piSessionDirs } from './readers/find.ts'
import { RequestedNewsMailbox } from './requested-news.ts'
import { agentCounts, FOLDERS, folderSize, orphanChromes, type Resources } from './resources.ts'
import { chainWords, fitHarness, type Harness, harnessProblem, harnessWords, type RestartAllRow, recentChat, restartAllWords, restartHint, restartInfo, sameHarness } from './restart.ts'
import { type Cut, carryOn, type LoopState, momentOf, providerError, Retries, type Retry, resetOf, runOutOf } from './retry.ts'
import { opencodeRetry, screenRetry } from './retry-loop.ts'
import { backCard, canProbe, FIRST_WAIT, FRESH, type Outage, type Probe, QUIET, Returns, returnMode, sameModel } from './return.ts'
import { Revivals, type Wrong } from './revive.ts'
import { type RoomInput, withRooms } from './rooms.ts'
import { SECRET_NAME, secretPages, Vault } from './secrets.ts'
import { type Chain, CLI_NAME, EXECUTABLE_KEYS, kindOf, type Level, MAX_BACKUPS, ownAction, repositorySection, Settings } from './settings.ts'
import { StallWatch } from './stall.ts'
import { RESUME_SETTLE, type StartStep, Starts } from './start.ts'
import { taskIdsSection } from './task-ids.ts'
import { eventRules, type Happened, matches, type TriggerEvent, timeRule } from './trigger.ts'
import { Unread } from './unread.ts'
import { UsageFeed } from './usage-feed.ts'
import { periodOf, providerOf, type UsagePeriod, usageWindow, UsageLedger, periodWords } from './usage-ledger.ts'
import { startVoice } from './voice.ts'
import { type Wait, WaitAlerts } from './wait-alerts.ts'
import { diffFiles, diffPatch, listFiles, pullRequest, readFile } from './worktree.ts'
import { findGateLog, readGateLog } from './gate-log-view.ts'
import { parseGateLogName } from './engine/gate-log.ts'

/** a coordinator that waits for room under the caps (source.ts capWaits): its start, or its takeover after the cut-off `r`
 *  on the model `on` */
type CapWait = { kind: 'start'; at: number } | { kind: 'takeover'; at: number; on: string; r: Retry }

/** a start that never became a turn, in one line for the chat and the task: which CLI, and the reason it stopped on */
const startWords = (kind: string | undefined, why: string) => `${kind ? (CLI_NAME[kind] ?? kind) : 'Its agent'} couldn't start: ${why}`

/** a role's slots in the catalog's news, as its owner's words before "primary" or "backup 1": the tasks' primary, the reviewer's */
const ROLE_OWNER: Record<MatrixRole, string> = { task: "tasks'", coordinator: "coordinators'", reviewer: "reviewer's", advisor: "advisor's" }

function userName(): string {
  const set = readJson<{ user?: string }>('config.json', {}).user
  if (set) return set
  try {
    const n = execSync('git config --global user.name', { encoding: 'utf8' }).trim().split(/\s+/)[0]
    if (n) return n
  } catch {
    /* no git name */
  }
  const u = process.env.USER ?? 'You'
  return u[0].toUpperCase() + u.slice(1)
}

export class LiveSource extends Emitter<SourceEvents> implements Source {
  readonly kind = 'live' as const
  /**
   * The screen's per-boot proof of its own writes (SEC-04). Minted here, never written to a file or an HTTP header a
   * caller chooses: the server hands it to the live socket once at boot, and only a write carrying it back may change
   * an executable setting. The shepherdr command writes settings directly and needs none.
   */
  readonly writeCapability = randomBytes(32).toString('hex')
  user = userName()
  settings = new Settings()
  /** the published names the app answers to (app.hosts), read fresh so a change to the setting needs no restart */
  hosts(): string[] {
    return parseHosts(this.settings.get('app.hosts'))
  }
  places = new Places()
  agents = new Agents()
  chats = new Chats(
    this.agents,
    (k) => this.chatName(k),
    () => this.user,
    (p) => this.peerOf(p),
    (k) => this.watched.includes(k),
  )
  /** what each model call of Shepherdr's agents used, by the hour, and each provider's run-outs (usage-ledger.ts), read
   *  from the agents' logs (usage-feed.ts); also the per-chat totals a task's row joins */
  usage = new UsageLedger()
  /** Settings → Models → Ranking: what the logs, the tasks and the human's ratings say of each model (eval-ledger.ts) */
  evalLedger = new EvalLedger()
  engine = new Engine(this.agents, this.chats, this.places, this.settings, undefined, this.usage, this.evalLedger)
  automations = new Automations()
  heartbeats = new Heartbeats()
  /** Autopilot's Run now: the wake a tap waits for, and the one its turn runs */
  wakeQueue = new Wakes()
  artifacts = new Artifacts()
  /** agents' secrets: one file on the main machine, which a worker for another machine reads there */
  vault = new Vault(process.env.SHEPHERDR_MAIN_HOME || HOME)
  /** opens an artifact at phone width before anyone sees it (a test puts its own here) */
  checker: Checker = browserChecker(
    // on this machine, whichever machine the artifact came from
    (args) => sh(['agent-browser', ...args], HOME, { timeoutMs: 45_000, here: true }),
    (html, data) => wrapPage(html, { check: true, phone: true, data }),
  )
  /** turns the model's provider cut off: waited out and tried again, then a task's backup agent or the human (retry.ts) */
  retries = new Retries({
    nudge: (key, text) => {
      // a task stopped, paused or finished meanwhile is left as it is
      if (key.includes('/') && !this.engine.mayRetry(key)) return this.retries.clear(key)
      this.agents.send(key, text, { ensure: this.starter(key) }).catch(() => undefined)
    },
    over: (key, r) => this.cannotGoOn(key, r),
    changed: (key) => {
      if (key.includes('/')) this.engine.retried(key)
      this.emit('snapshot')
    },
    runOut: (key, cut, reason) => this.ranOut(key, cut, reason),
    // a backup that can take the agent over makes a passing error a short wait and a second cut a handover (retry.ts)
    backup: (key) => (key.includes('/') ? this.engine.canHandOver(key.split('/')[0]) : this.coordinatorCanHandOver(key)),
    model: (key) => {
      const rec = this.agents.record(key)
      return rec ? keyOf(rec.kind, rec.model) : undefined
    },
    zone: () => this.settings.zone(),
  })
  /** how long after its turn ended an agent's log may still name the provider cut that ended it: OpenCode's mirror writes
   *  the failure a moment later (WEB-137: 7 s), so the cut is looked for again that long */
  lateCutFor = 60_000
  /** the chats whose turn ended and whose log is looked at again for a cut, and until when */
  private lateCuts = new Map<string, number>()
  /** a working CLI's own retry state is read on this pace; a cut at the end of a turn is watched separately */
  loopEvery = 5_000
  private looping = false
  /** a test puts its own reader here so no CLI or herdr is reached; by default OpenCode's API first, then the screen */
  loopReader: (key: string, rec: AgentRecord, now: number) => Promise<LoopState | undefined> = (key, rec, now) => this.readLoop(key, rec, now)
  usageFeed = new UsageFeed(this.usage, () => this.agents.records, this.evalLedger)
  /** Settings → Models → Quotas (quotas.ts): Claude Code's /usage, Command Code's account (its key from Secrets), and the
   *  alerts of every window at the warning share. A test puts its own Claude read and Command Code's fetch here, so no
   *  real CLI or API is called from one */
  claudeRead: (now: () => number, opts?: { configDir?: string; label?: string }) => Promise<Reading> = (now, opts) => readClaude(now, undefined, opts)
  commandFetch: typeof fetch = fetch
  quotas = new Quotas({
    usage: this.usage,
    readers: { claude: () => this.claudeRead(Date.now), 'pi.commandcode': () => this.readCommandCode() },
    extraReaders: () =>
      Object.fromEntries(
        accounts().map((a) => [
          a.id,
          {
            switchKey: `quota.${a.id}`,
            read: () => this.claudeRead(Date.now, { configDir: a.configDir, label: a.label }),
          },
        ]),
      ),
    on: (key) => this.settings.get(key) !== 'off',
    alertAt: () => alertShare(this.settings.get('quota.alertAt')),
    alert: (provider, window, title, body) =>
      this.alert({ id: randomUUID(), from: 'Shepherdr', title: clip(title, TITLE_MAX), body: clip(body, BODY_MAX), go: { place: placeId.home() }, tag: `quota:${provider}:${window}` }),
    emit: () => this.emit('snapshot'),
    // a finished read may move a provider past its switch point or back under it: the held tasks decide again. Never
    // before the agents were looked at once: the first reads run as the server starts, and one that ends at once (a hint,
    // no key) found every working agent still unknown, so each cap read free and a held task started past it (2.0.99:
    // two tasks past a space's cap of 2, one at each start of a swap)
    read: () => {
      if (this.agents.looked) this.engine.release()
    },
    main: !BOX,
  })
  /** the primary models of the roles whose agents a backup took over: asked now and then whether they answer again
   *  (Settings → Agents → When the primary is back; return.ts) */
  returns = new Returns()
  /** one pass of the way back at a time (watchReturns): its probes, and the restarts that take agents back */
  private returning = false
  /** what the advisor was asked, per question (Settings → Agents → Advisor; advisor.ts) */
  advices = new Advices()
  /** one advisor run at a time, the human's own first */
  private advising = false
  /** the consults whose run goes on now (their records say asking): one lost with a restart is not counted open */
  private consulting = new Set<string>()
  /** what your alert command was told of what waits on you (wait-alerts.ts) */
  waitAlerts = new WaitAlerts()
  /** run one advisor (a test puts its own here) */
  runAdvisor: typeof runAdvisor = runAdvisor
  /** this machine's load, memory, disks and herdr, sampled every 30 seconds; its coordinator hears when one is past
   *  its limit (Settings → the machine). Tests never measure the machine they run on: they tick it themselves */
  health = new Monitor(
    () => this.settings.machine(),
    () => this.agents.reachable,
    (e) => void this.onHealth(e).catch(() => undefined),
    undefined,
    // compact: health.json is machine state now, not a file to read, and a week of samples comes to at most about 115 KB
    { read: () => readJson<HealthKept>('health.json', {}), write: (w) => writeJson('health.json', w, undefined, true) },
    () => this.emit('snapshot'),
  )
  /** when each chat last had something new, and how far you have read each (on the main machine) */
  unread = new Unread()
  /** when this server started: only what comes after it buzzes as a new message */
  private born = Date.now()
  private requestedNews = new RequestedNewsMailbox(process.env.SHEPHERDR_MAIN_HOME ?? HOME)
  private drainingNews = false
  private watched: string[] = []
  /** the task whose card went up last, for its news that follows at once */
  private carded?: string
  private terms: string[] = []
  private timers: ReturnType<typeof setInterval>[] = []
  private replyFns = new Map<string, Set<(t: string) => void>>()
  private lastAgentMsg = new Map<string, string>()
  /** coordinators being started again in their own folder (reseat) */
  private reseating = new Set<string>()
  /** agents that stopped or run on outdated files, started again by Shepherdr (revive.ts) */
  revivals = new Revivals()
  private reviving = new Set<string>()
  /** what each start has shown, and what was said of it: a start that never becomes a turn (start.ts) */
  starts = new Starts()
  private watchingStarts = new Set<string>()
  /** the launch each chat's agent began a turn in: a start it has since left is never looked at again */
  private begunStarts = new Map<string, number>()
  /** when a busy machine last had its finished tasks' browsers closed */
  private sweptAt = 0
  devices: () => string[] = () => []
  pushWarnings: () => string[] = () => []
  /** the main machine runs every other machine saved in herdr, each from a worker of its own (machines.ts); a worker
   *  is one of those (box.ts) */
  peers: Machines | null = BOX ? null : new Machines(process.env.NODE_ENV === 'test' ? null : undefined)
  /** a worker's copy of its machine's agent logs, as they grow */
  mirror = BOX ? new Mirror(BOX) : null
  /** Settings → Models → profiles (profiles.ts): this machine's named settings, kept in profiles.json */
  private profileStore = new ProfileStore()
  /** the models each CLI lists, by when each was first and last seen (model-catalog.ts), kept in model-catalog.json */
  catalog = new ModelCatalog()
  /** the results of the models' tests (model-tests.ts), kept in model-tests.json: the queue and the human's run record them, and the
   *  policy reads what the file holds */
  tests = new ModelTests()
  /** the runner of a model test (model-test.ts): the queue and `model-test-run` call it, and a test puts a fake in its place */
  testRunner: (h: Harness) => Promise<ModelTest> = runModelTest
  /** whether a test runs now, the queue's call or one model's run: never two at once */
  private testing = false
  /** the model under test now, by key (the tests' view's `running`) */
  private testKey?: string
  /** the model policy (model-policy-run.ts): its proposals for the tasks' chain, kept in model-policy.json; main machine only */
  private policyStore = new PolicyStore()
  policy = new ModelPolicy(
    this.policyStore,
    (now) => ({ settings: this.settings, catalog: this.catalog.view(now, tierIn(this.settings)), tasks: this.evalLedger.allTasks(), tests: this.tests.all(), spaces: this.matrixSpaces() }),
    (keys) => this.policyWritten(keys),
  )
  profiles = new Profiles(
    this.profileStore,
    () => this.profileSite(),
    (changes) => this.profilesWritten(changes),
  )
  /** the profiles' schedules (profile-schedule.ts): applied when due, on the main machine only */
  profileSchedules = new ProfileSchedules(this.profileStore, this.profiles, {
    zone: () => this.settings.zone(),
    main: () => !BOX,
    retune: (changes) => this.profileRetune(changes),
    report: (text, failed, name) => this.profileReport(text, failed, name),
  })
  /** each task's shared browser */
  browsers = has('browser')
    ? new Browsers({
        host: NAME,
        user: () => this.user,
        working: (task) => this.agents.status(`${task}/Agent`) === 'working',
        tell: (task, text) => void this.agents.send(`${task}/Agent`, hidden(text, 'browser')).catch(() => undefined),
        idleClose: (task) => {
          const t = this.engine.task(task)
          return this.settings.idleClose(t ? this.levelOf(t.project) : 'machine')
        },
      })
    : null

  /** the event loop, watched: what held it when it stalled (stall.ts) */
  readonly stall = new StallWatch()

  /** Settings → Models → Limits & usage' view and Queue's view, each kept for the next asker (limitsNow, queueNow): the tables and the
   *  whole queue are a build each, and several screens may have the page open. Nothing of one outlives LIMITS_KEPT of the moment
   *  it was built, and a setting change or a held line that changed drops both at once. */
  private limitsKept: { at: number; key: string; held: string; view: LimitsView }[] = []
  private queueKept?: { at: number; held: string; view: QueueView }
  /** how many times each view was built since this started, never counting the asks a kept one answers */
  limitsBuilds = 0
  queueBuilds = 0

  /** processes of finished tasks still running, found hourly (RES-03); named in doctor with a ready kill line */
  orphansFound: Finding[] = []
  private orphanSignature = ''
  /** the process table the sweep reads, and how proof-marked orphans are ended once allowed; tests inject both */
  orphanSource: ProcessSource = orphanSystemSource
  orphanOpts: ScanOpts = scanOpts
  orphanEnd: (pids: number[]) => Promise<number[]> = (pids) => endOrphans(pids, endDeps)
  /** off until the operator answers whether the sweep may end proof-marked orphans: report-only until then */
  autoKillProof = false
  /** the reads behind RES-09's doctor line; a test injects a fake home so nothing here reads this machine's installs */
  installIO: InstallIO = systemInstallIO
  /** the checkout this install runs from; a test names a fake github-installations layout */
  installRoot = ROOT
  /** doctor's resource lines (RES-11); a test injects counts and sizes so doctor never measures this machine */
  resourceReader: () => Promise<Resources> = () => this.resourceFacts()
  /** the folder doctor measures for check logs; a test points it at a temporary tree */
  checkLogRoot = process.env.SHEPHERDR_CHECK_LOG_ROOT ?? join(homedir(), '.cache', 'shepherdr', 'check-local')
  /** RES-09: superseded herdr installs older than the retention that no process runs from. Report-only: the operator
   *  has not said whether Shepherdr may delete another install's folder, so nothing here removes one. */
  staleInstallLines(): string[] {
    return installLines(staleInstalls(this.installRoot, this.installIO), Math.round(INSTALL_AGE_MS / 86_400_000))
  }

  /** the extracted CLI verb surface, bound to this source (cli-commands.ts) */
  private cliCommands!: CliCommands

  constructor() {
    super()
    if (process.env.NODE_ENV !== 'test') this.stall.start()
    // what each health sample keeps of this server itself (health.ts's PerfSample, which doctor reads): how late the
    // loop's tick came since the sample before, the stalls it made, the slowest pass named, and the agents working
    this.health.perfNow = () => ({
      ...this.stall.drainPerf(),
      working: Object.values(this.agents.records).filter((r) => this.agents.status(r.key) === 'working').length,
    })
    // a route provisioned while the loop stalls is answered late by its own timers: bindRoute waits for the loop to keep
    // up before it trusts a check, without polling herdr any more often than it does today
    this.agents.healthy = () => !this.stall.stalls.length || Date.now() - this.stall.stalls.at(-1)!.at > 1500
    this.agents.timed = (label, f) => this.stall.run(label, f)
    this.timers.push(setInterval(() => this.stall.run('drainRequestedNews', () => void this.drainRequestedNews()), 1000))
    this.agents.secretScope = (chat) => {
      const space = /^[^/]+\/(Agent|Reviewer)$/.test(chat) ? this.engine.task(chat.split('/')[0])?.project : this.places.find(chat)?.id === chat ? chat : undefined
      return space ? [space, placeId.machine(), 'all'] : undefined
    }
    mkdirSync(HOME, { recursive: true })
    // what the Watcher kept, from before agents reported their own progress
    for (const f of ['watcher.json', 'watcher-call.json']) rmSync(join(HOME, f), { force: true })
    if (this.mirror) {
      this.followLogs()
      this.mirror.start()
      this.timers.push(setInterval(() => this.stall.run('followLogs', () => this.followLogs()), 5000))
      // the Everywhere defaults: the main machine's, read from its settings as they change
      this.stall.run('adoptEverywhere', () => this.adoptEverywhere())
      this.timers.push(setInterval(() => this.stall.run('adoptEverywhere', () => this.adoptEverywhere()), 3000))
    }
    this.peers?.on('snapshot', () => {
      // another machine's task may be what a queued task here waits for
      this.engine.recheck()
      this.emit('snapshot')
    })
    this.peers?.on('heartbeat', () => {
      this.engine.recheck()
      this.emit('heartbeat')
    })
    this.engine.peerTask = this.peers ? (machine, id) => this.peerTask(machine, id) : undefined
    // held tasks start once this machine has room: by its load (once measured) and herdr answering
    this.engine.machine = () => (has('health') && this.health.last ? { busy: this.health.busy(), herdr: this.agents.reachable } : undefined)
    this.peers?.on('chat', (key) => this.emit('chat', key))
    this.peers?.on('terminal', (key, screen) => this.emit('terminal', key, screen))
    this.peers?.on('alert', (a) => this.emit('alert', this.renamed(a)))
    this.peers?.on('news', (machine, n) => this.peerNews(machine, n))
    this.chats.onPost = (key) => this.fresh(key)
    this.chats.onRead = (key) => {
      this.emit('chat', key)
      this.fresh(key)
    }
    this.agents.on('routed', (key) => this.engine.routeRecovered(key))
    this.agents.on('status', (key, st) => {
      if (key === '*') return this.emit('snapshot')
      this.revivals.status(key, st)
      this.engine.agentStatus(key)
      this.fresh(key)
      // its turn ended: maybe its provider cut it off, and its log may say so a moment later (OpenCode's mirror writes
      // the failure seconds after the turn, WEB-137): looked at again while the window lasts. A blocked agent's turn
      // has not ended (a menu is up), so its log is only armed, never read for a cut yet (lookForLateCut)
      if (st === 'blocked') this.watchLateCut(key)
      else if (st !== 'working') {
        this.watchLateCut(key, this.checkCut(key))
        this.reseat(key)
      }
      this.emit('snapshot')
      this.chats
        .readMenu(key)
        .then(() => this.emit('chat', key))
        .catch(() => {})
    })
    this.agents.on('logs', (key) => this.watched.includes(key) && this.emit('chat', key))
    this.agents.on('sent', (item) => {
      if (item.command) void followCommand(this.agents, this.chats, item, (key) => this.emit('chat', key))
      // anything else that goes in wakes it: the count of tries starts again
      if (item.text !== carryOn(this.retries.get(item.key)?.reason ?? '')) this.retries.clear(item.key)
      this.engine.sent(item.key)
      this.emit('chat', item.key)
    })
    this.agents.on('failed', (key) => this.emit('chat', key))
    // the agent a message waits for would not start: a task waits for room on its model or shows why; a coordinator's own
    // start has said it already (coordinator: a card, and its wait for room, coordinatorsWaiting)
    this.agents.on('unstarted', (key, e) => {
      if (key.includes('/')) this.engine.startRefused(key, e)
    })
    this.agents.on('output', (key) => {
      if (this.terms.includes(key)) this.agents.screen(key).then((s) => this.emit('terminal', key, s))
    })
    this.engine.on('changed', () => this.emit('snapshot'))
    this.engine.retry = (key) => this.retries.get(key)
    // a task's backup went in for a reason waiting can't fix: what the primary may answer again to (return.ts)
    this.engine.noteTookOver = (t, ran, to, why) => {
      const space = this.places.space(t.project)?.name
      if (!space) return
      // a task of a priority with a chain of its own has that chain's primary (and its own outage: its priority's)
      const level = this.chainLevelOf(t)
      const primary = this.settings.harness('task', space, level)
      // only a role whose agent ran the harness Settings name: one of its own (`task add --agent …`) that ran out is no
      // primary coming back — a restart would take it to Settings' pair, not to what it ran
      // a backup that went in is no model out: a new task may start, and one this outage took back may come back again
      if (sameHarness(ran, primary))
        this.returns.note({ role: 'task', space, primary, to, why, at: Date.now(), ...(level ? { level } : {}) }, { key: `${t.id}/Agent`, allOut: false, resetAt: this.resetOfTakeover(why, primary) })
    }
    // an error that passes by itself handed a task over: its model is held out for a while (return.ts Returns.hold)
    this.engine.holdModel = (ran, until) => this.holdModel(ran, until)
    // a task cut off for good waits for the human: started again once its provider answers (return.ts)
    this.engine.noteStuck = (t, ran, why) => {
      const space = this.places.space(t.project)?.name
      if (space === undefined) return
      const level = this.chainLevelOf(t)
      this.noteStuck('task', space, ran, why, this.engine.backupHarnesses('task', space, t.set, level), `${t.id}/Agent`, level)
    }
    // a space whose models all ran out starts no task (each would be cut off too), and its cut-off tasks go back to
    // work before a new one takes a slot
    this.engine.startsWait = (t) => this.startsWait(t)
    // a provider that is out now is not chosen for a start (engine.chainOptions): the run-outs and the return watch's outage
    this.engine.outNow = (key) => this.outNow(key)
    this.engine.quotaNow = (key, space) => this.quotaNow(key, space)
    this.engine.quotaLast = (space) => switchLastOf(this.settings.get('quota.switchLast', space || undefined))
    // a task the way back takes again shows in line, not as one that needs the human
    this.engine.goesBack = (t) => this.goingBack.get(`${t.id}/Agent`)
    // a task whose priority was raised waits to move onto its priority's models: its row says where, and until when
    this.engine.levelMoveWords = (t) => this.levelMoveWords(t)
    // an outage kept before this start (or written by another path) and a Settings that has since named a different primary:
    // it is no longer the model it remembers — drop it, or retarget it — before anything reads it
    this.reconcileReturns()
    // known at once after a start, not only at the watch's first pass ten minutes on
    if (process.env.NODE_ENV !== 'test') setTimeout(() => this.refreshGoingBack(), 0)
    // a coordinator's takeover a restart cut short is taken again once herdr has told which agents are alive (as tasks')
    if (process.env.NODE_ENV !== 'test') setTimeout(() => this.resumeHandovers(), 15_000).unref?.()
    // Shepherdr's agents start knowing whether your alert command is told what they wait on you for: their CLI's own
    // notifier (a hook of yours) may stand aside (box.ts agentEnv)
    notifiesWith(() => !!this.settings.alertCommand())
    // what waits on you, told by your alert command too (wait-alerts.ts): a look every few seconds
    if (process.env.NODE_ENV !== 'test') this.timers.push(setInterval(() => this.stall.run('tellWaits', () => this.tellWaits()), WAIT_LOOK))
    this.artifacts.migratePages(
      (chat) => (chat.includes('/') ? (this.engine.task(chat.split('/')[0])?.project ?? placeId.home()) : chat),
      (chat, id) => this.chats.repostPage(chat, id),
    )
    // a turn cut short (Esc, a prompt turned down) runs no hook: its log says it is over
    this.agents.endedSince = (key, at) => this.chats.endedSince(key, at)
    this.agents.beforeInput = async (key) => {
      if (!['working', 'gone'].includes(this.agents.status(key)) && (await this.chats.readMenu(key, true))) this.emit('chat', key)
    }
    // a card of a start's screen with nothing to choose holds nothing: typing cannot pick what is not there
    this.agents.menuUp = (key) => this.menuAnswers.has(key) || !!this.chats.menu(key)?.choices.length
    this.engine.on('card', (t, status, sub) => this.onCard(t, status, sub))
    // a task's question shows on its needs-you card in its space's chat too: the card follows it
    this.on('chat', (key) => {
      const t = key.endsWith('/Agent') ? this.engine.task(key.slice(0, -'/Agent'.length)) : undefined
      if (!t) return
      if (this.watched.includes(t.project)) this.emit('chat', t.project)
      // no one looks at it now: its card still keeps what it asks, to show how it was answered
      else if (this.engine.statusOf(t) === 'need') this.syncAsks(t.project)
    })
    this.engine.on('news', (project, text, kind, about, card) => this.news(project, text, kind, about, card))
    this.engine.on('gone', (t, forget) => {
      // stopped, closed or deleted: no try is due any more
      this.retries.clear(`${t.id}/Agent`)
      void this.browsers?.close(t.id, forget).catch(() => undefined)
    })
    if (this.browsers && process.env.NODE_ENV !== 'test') {
      // browsers left from before a restart, or opened again after their task ended (tests never sweep this machine's)
      const sweep = () => void this.sweepBrowsers().catch(() => undefined)
      this.timers.push(setTimeout(sweep, 20_000) as unknown as ReturnType<typeof setInterval>, setInterval(sweep, 600_000))
      // processes a finished task left running: the same cadence, named in doctor (RES-03)
      this.timers.push(
        setTimeout(() => void this.sweepOrphans().catch(() => undefined), 20_000) as unknown as ReturnType<typeof setInterval>,
        setInterval(() => void this.sweepOrphans().catch(() => undefined), 3_600_000),
      )
      // browsers left idle (Settings, browser.idleClose): looked for once a minute
      this.timers.push(setInterval(() => this.stall.run('closeIdle', () => void this.browsers?.closeIdle().catch(() => undefined)), 60_000))
    }
    if (process.env.NODE_ENV !== 'test') {
      // coverage-exempt: the timer itself, like the browser sweeps' above (a test never parks this machine's agents);
      // parkIdleAgents is test/agents-idle-park.test.ts's
      const park = () => void this.parkIdleAgents().catch(() => undefined)
      this.timers.push(
        setTimeout(park, 30_000) as unknown as ReturnType<typeof setInterval>,
        setInterval(() => this.stall.run('parkIdleAgents', park), 5 * 60_000),
      )
    }
    this.agents.start()
    // the space the machine's and All machines' coordinators shared is the home space's now; their agents close
    void this.agents.space(HOME_SPACE.label, HOME_SPACE.was).catch(() => undefined)
    if (this.places.retired.length) this.retire(this.places.retired)
    this.sayTookOver()
    // watched chats: read new log lines once a second; schedules once a minute
    this.timers.push(setInterval(() => this.stall.run('pollChats', () => this.pollChats()), 1000))
    // a provider retrying inside a CLI's turn: herdr still says "working", so only the CLI's own state tells us
    if (process.env.NODE_ENV !== 'test') this.timers.push(setInterval(() => this.stall.run('watchRetryLoops', () => void this.watchRetryLoops().catch(() => undefined)), this.loopEvery))
    // parsed chat events are bounded: idle chats put theirs away every ten minutes (PERFS-07)
    this.timers.push(setInterval(() => this.stall.run('chatMemory', () => this.chats.sweep()), 600_000))
    // a ledger from before the harness keys: its run-outs take the keys of their chats' CLIs (usage-ledger.ts), then the feed reads on
    this.usage.migrateRunOuts((chat) => this.agents.records[chat]?.kind)
    // what the advisor was asked counts in a model's row, and a task finished before this ledger existed gets its record now
    this.engine.adviceCount = (chat) => this.advices.countOf(chat)
    this.backfillEvals()
    if (process.env.NODE_ENV !== 'test') this.usageFeed.start()
    // a reply in a turn that goes on (or one only background work follows) changes no status: looked for here
    this.timers.push(setInterval(() => this.stall.run('fresh', () => Object.keys(this.agents.records).forEach((k) => this.agents.status(k) !== 'gone' && this.fresh(k))), 5000))
    this.timers.push(setInterval(() => this.stall.run('runSchedules', () => this.runSchedules()), 60_000))
    // the models each CLI lists, read again every ten minutes on the main machine (the first read half a minute after start)
    if (process.env.NODE_ENV !== 'test') {
      // the queue of model tests starts once the read has settled, failed or not: a test may take minutes, so the read's guard never waits for it
      // coverage-exempt: the timer wiring, guarded like the sweeps above; refreshCatalog is test/model-catalog-source.test.ts's
      const catalog = () => this.stall.run('refreshCatalog', () => void Promise.allSettled([this.refreshCatalog()]).then(() => this.testModels().catch(() => undefined)))
      this.timers.push(setTimeout(catalog, 30_000) as unknown as ReturnType<typeof setInterval>, setInterval(catalog, 600_000))
    }
    // the quota reads: each minute looks for the reads that are due (each every ten minutes), the first one at once
    if (process.env.NODE_ENV !== 'test') {
      void this.stall.run('quotas.tick', () => void this.quotas.tick())
      this.timers.push(setInterval(() => this.stall.run('quotas.tick', () => void this.quotas.tick()), 60_000))
    }
    // a profile's schedule that came due while Shepherdr was off: the latest one applies now (profile-schedule.ts)
    this.profileSchedules.tick()
    // whether a primary that ran out answers again: never at boot, the first look a minute after this machine started
    // (an outage kept before a restart, its wait long over, is asked then), and every minute after that; never beside
    // work on the model it asks (watchReturns)
    if (process.env.NODE_ENV !== 'test')
      this.timers.push(
        setTimeout(() => {
          void this.stall.run('watchReturns', () => void this.watchReturns().catch(() => undefined))
          this.timers.push(setInterval(() => this.stall.run('watchReturns', () => void this.watchReturns().catch(() => undefined)), 60_000))
        }, FIRST_LOOK) as unknown as ReturnType<typeof setInterval>,
      )
    // a task whose priority was raised moves onto its priority's models at a safe point: looked for every ten seconds (no task
    // has the mark most of the time, and the look is nothing then), so a move is not left waiting a minute for the way back's pass
    if (process.env.NODE_ENV !== 'test') this.timers.push(setInterval(() => this.stall.run('moveByPriority', () => void this.moveByPriority().catch(() => undefined)), 10_000))
    // a question that waited long enough for the human goes to the advisor by itself (watchAdvice)
    if (process.env.NODE_ENV !== 'test') this.timers.push(setInterval(() => this.stall.run('watchAdvice', () => void this.watchAdvice().catch(() => undefined)), 30_000))
    // heartbeats: looked for twice a minute, so a busy coordinator gets its own soon after its turn ends
    this.timers.push(setInterval(() => this.stall.run('heartbeat', () => this.heartbeat()), 30_000))
    // the heartbeat is a refresh, not a change: app.ts keeps the last revision when the bytes are the same
    this.timers.push(setInterval(() => this.emit('heartbeat'), 30_000))
    if (process.env.NODE_ENV !== 'test') this.timers.push(setInterval(() => this.stall.run('healthTick', () => this.healthTick()), 5000))
    if (process.env.NODE_ENV !== 'test') this.timers.push(setInterval(() => this.stall.run('revive', () => void this.revive().catch(() => undefined)), 15_000))
    // a start that never becomes a turn: looked at twice a second past its first look, so a card or an error comes
    // within seconds of it stopping, not at the stalled notice twenty minutes later
    if (process.env.NODE_ENV !== 'test') this.timers.push(setInterval(() => this.stall.run('watchStarts', () => void this.watchStarts().catch(() => undefined)), 2000))
    this.cliCommands = createCliCommands(this)
  }

  /** once, after Shepherdr replaced herdr-projects here (scripts/take-over.ts): what it did, in the home space's chat */
  private sayTookOver() {
    const rec = readJson<TookOver | null>(TOOK_OVER, null)
    if (!rec || rec.said) return
    this.chats.post(placeId.home(), { id: `took-over:${rec.at}`, text: rec.text })
    writeJson(TOOK_OVER, { ...rec, said: true })
  }

  /** the agents of the machine's and All machines' coordinators, closed once herdr shows them (their chats live on in
   *  the home space): looked for a few minutes after the start that moved them */
  private retire(names: string[], tries = 60) {
    const left = names.filter((n) => {
      const a = this.agents.live.get(n)
      if (a) void herdr.closePane(a.pane_id).catch(() => undefined)
      return !a
    })
    if (left.length && tries > 0) this.timers.push(setTimeout(() => this.retire(left, tries - 1), 5000) as unknown as ReturnType<typeof setInterval>)
  }

  /** the shared browsers whose task stopped, is done or gone: closed (and a done or gone one's profile removed). Says
   *  which tasks they were */
  async sweepBrowsers(): Promise<string[]> {
    if (!this.browsers) return []
    const task = (id: string) => this.engine.tasks.find((t) => t.id === id)
    return this.browsers.sweep(
      (id) => !!task(id) && !ended(task(id)!) && !task(id)!.stopped && !task(id)!.archived,
      (id) => !task(id) || ended(task(id)!),
    )
  }

  /** when an agent was last alive: its newest log's write (a session file grows while its CLI answers, and a mirror
   *  only when its session did), else when it started. Read the same way after a restart of Shepherdr, so a long idle
   *  is not counted anew */
  private lastLife(key: string, now = Date.now()): number {
    const r = this.agents.record(key)
    if (!r) return now
    let at = r.started
    for (const f of r.logs.slice(-2)) {
      try {
        const m = statSync(f).mtimeMs
        if (m > at) at = m
      } catch {
        /* a log gone between the look and the stat */
      }
    }
    return at
  }

  /** Idle agents past Settings (agents.idleClose, coordinators on their own gate, off by default) parked: their pane
   *  and CLI close and what they left running is reaped with them, their chat says a message starts them again, and
   *  the record keeps that they were parked (agents.park). Never one at work, on a menu or its CLI's own question,
   *  with work it started in the background still running, with a message waiting to go in or one gone in lately, one
   *  whose task's review round or way into main holds it (the machinery gives it its next word, not the human), or one
   *  with no session to come back to. Says which agents were parked. */
  async parkIdleAgents(now = Date.now()): Promise<string[]> {
    if (!launchesAgents() || !this.agents.reachable) return []
    const out: string[] = []
    for (const [key, r] of Object.entries(this.agents.records)) {
      // a chat of another role (a legacy reviewer): the engine puts it away itself
      if (key.includes('/') && !key.endsWith('/Agent')) continue
      if (r.finished || r.fresh || r.handover || this.agents.busy(key)) continue
      const a = this.agents.info(key)
      if (!a || a.launch_pending || a.interactive_ready === false) continue
      const st = this.agents.status(key)
      if (st !== 'idle' && st !== 'done') continue
      const held = key.includes('/') ? this.engine.task(key.split('/')[0]) : undefined
      const ms = key.includes('/') ? this.settings.agentIdleClose(held ? this.levelOf(held.project) : 'machine') : this.places.coordinator(key) ? this.settings.coordinatorIdleClose() : null
      if (!ms) continue
      if (this.agents.background(key) || this.agents.waiting(key).length) continue
      // something went in to it lately (news, a nudge, your words): its answer may be on its way, never counted yet
      if (this.agents.typedSince(key, now - 10 * 60_000).length) continue
      if (this.chats.openCard(key) || this.chats.openQuestion(key) || this.chats.startMenuUp(key)) continue
      if (held && this.engine.machineryHoldsAgent(held)) continue
      // a parked agent must come back on its session: each CLI resumes by its own id (agents.ts args) — claude and pi
      // by the session id their record keeps, opencode and agy by the one their mirror is named by, codex by the uuid
      // in its last log's name — so a record with none to resume by is left as it is
      const resumable = r.kind === 'codex' ? r.logs.some((f) => /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/.test(f)) : !!r.sessionId
      if (!resumable) continue
      const idle = now - this.lastLife(key, now)
      if (idle < ms) continue
      await this.agents.park(key, now)
      this.chats.post(key, {
        id: `parked:${key}:${now}`,
        card: { id: `parked:${key}:${now}`, text: `Parked: idle ${span(idle)}. Its pane closed to free memory; a message here starts it again on the same session.` },
      })
      out.push(key)
    }
    if (out.length) this.emit('snapshot')
    return out
  }

  /** what already escaped the close reap: named in doctor, with a ready kill line. Proof-marked ones may be ended
   *  once the operator says so; until then nothing here kills. A change in the set is named in the home space's news. */
  async sweepOrphans(): Promise<Finding[]> {
    const found = scanOrphans(readOrphanRows(this.orphanSource), this.orphanOpts)
    this.orphansFound = found
    const kills = this.autoKillProof ? proofPids(found) : []
    if (kills.length) await this.orphanEnd(kills).catch(() => undefined)
    const sig = found.map((f) => `${f.pid}:${f.kind}`).join(',')
    if (sig && sig !== this.orphanSignature) this.news(placeId.home(), orphanNews(found, kills), 'stalled')
    this.orphanSignature = sig
    return found
  }

  /** what doctor measures on this machine (RES-11): idle/done agents by CLI, kept work, Chrome processes of done or
   *  gone tasks, and the sizes of the folders Shepherdr fills. Read only: nothing here starts, kills or removes. */
  private async resourceFacts(): Promise<Resources> {
    const { idle, done } = agentCounts(this.agents.records, (key) => this.agents.status(key))
    const live = new Set(this.engine.tasks.filter((t) => !ended(t) && !t.stopped && !t.archived).map((t) => t.id))
    const chromes = orphanChromes(this.browsers ? await this.browsers.chromes() : [], live)
    const folders = [...FOLDERS.map((name) => ({ name: name as string, bytes: folderSize(join(boxDir(), name)) })), { name: 'check logs', bytes: folderSize(this.checkLogRoot) }]
    return { idle, done, kept: this.engine.keptLeftovers(), chromes, folders }
  }

  /** a look at this machine: limits judged, held tasks started where there is room, the screen told of new numbers */
  healthTick(now = Date.now()) {
    const at = this.health.last?.at
    this.health.tick(now)
    // too busy to start held tasks: browsers finished tasks left open go first (at most once a minute); an I/O wait is
    // no reason to close one (onHealth skips it too: a browser's frames are memory and CPU, not I/O)
    const why = this.health.last?.at !== at ? this.health.busy() : undefined
    if (why && why !== 'io' && now - this.sweptAt > 60_000) {
      this.sweptAt = now
      void this.sweepBrowsers().catch(() => undefined)
    }
    // the held tasks start where there is room, once the agents were looked at (a herdr slow to answer as the server
    // starts would leave every working agent unknown at the first tick, and each cap free)
    if (this.agents.looked) this.engine.release(now)
    // a question the advisor waits to answer goes on once a harness of its chain has room (the same look as the caps), and
    // so does a task's review round that waits for a reviewer
    void this.retryAdvice().catch(() => undefined)
    this.engine.retryReviews()
    if (this.health.last?.at !== at) this.emit('snapshot')
  }

  /** what a worker's mirror follows on its machine: the hooks, Claude Code's session files, and each agent's logs and
   *  the folders its CLI writes new ones in */
  private followLogs() {
    const b = BOX!
    const day = (t: number) => {
      const d = new Date(t)
      return `${b.home}/.codex/sessions/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
    }
    const dirs = [join(boxDir(), 'hooks'), ...new Set([`${b.home}/.claude/sessions`, ...accounts().map((a) => join(a.configDir, 'sessions'))]), day(Date.now()), day(Date.now() - 86_400_000)]
    const files: string[] = []
    for (const [key, r] of Object.entries(this.agents.records)) {
      const cwds = this.agents.logCwds(key)
      if (isClaude(r.kind)) dirs.push(...claudeProjectDirs(cwds, claudeConfigDirFor(r.kind, r.env)).map(task.unmirrored))
      if (r.kind === 'pi') dirs.push(...piSessionDirs(cwds).map(task.unmirrored))
      files.push(...r.logs.map(task.unmirrored))
    }
    this.mirror!.follow(dirs, files)
  }

  /** before it stops: the merges on their way finish (engine.drain) */
  drain() {
    return this.engine.drain()
  }

  stop() {
    this.stall.stop()
    this.peers?.stop()
    this.mirror?.stop()
    this.timers.forEach(clearInterval)
    this.agents.stop()
    this.engine.stop()
    this.retries.stop()
    this.usageFeed.stop()
    this.usage.stop()
    this.evalLedger.stop()
  }

  /** a provider ran out in a chat's turn (retry.ts): kept in the ledger, and alerted once per run of run-outs, the first
   *  one after the provider was fine (usage-ledger.ts wasOut) */
  private ranOut(key: string, cut: Cut, reason: string) {
    const rec = this.agents.record(key)
    if (!rec) return
    const model = keyOf(rec.kind, rec.model)
    // when it comes back: the provider's own words, or the wait its CLI named instead (OpenCode's free models' retryAfterMs)
    const reset = resetOf(cut.text, cut.at, this.settings.zone()) ?? (cut.retryAfterMs ? { when: momentOf(cut.at + cut.retryAfterMs), at: cut.at + cut.retryAfterMs } : undefined)
    const { wasOut, added } = this.usage.runOut({
      at: cut.at,
      key: model,
      chat: key,
      role: roleOfChat(key),
      reason,
      words: cut.text.replace(/\s+/g, ' ').trim().slice(0, 300),
      ...(reset ? { reset: reset.when, ...(reset.at !== undefined ? { resetAt: reset.at } : {}) } : {}),
    })
    this.emit('snapshot')
    if (!added || wasOut) return
    const provider = providerOf(model)
    // the reason says the reset when the provider gave one ("out of credit until 11 Nov, 17:44 GMT-3")
    const body = `${this.chatName(key)} was cut off: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}.`
    this.alert({
      id: randomUUID(),
      from: 'Shepherdr',
      title: clip(`${providerWords(provider)} ran out`, TITLE_MAX),
      body: clip(body, BODY_MAX),
      go: { place: key },
      tag: `runout:${provider}`,
      ...(key.includes('/') ? { task: true as const } : {}),
    })
  }

  /** Command Code's read: its key from Shepherdr's Secrets, the Everywhere level (the main machine's vault), never logged */
  private async readCommandCode(): Promise<Reading> {
    try {
      const key = this.vault.pick([COMMANDCODE_KEY], ['all']).found[COMMANDCODE_KEY]?.value
      return await readCommandCodeQuota(key, Date.now, { fetch: this.commandFetch })
    } catch (e) {
      return { reason: (e as Error).message }
    }
  }

  /** Settings → Models → Ranking: the rows a query ranks (model-ranking.ts), over what this machine recorded. The external
   *  benchmark, when the human keeps one at <home>/benchmark-ranking.csv, is only shown beside those numbers */
  modelRanking(query: RankingQuery = {}): ModelRanking {
    const externalBench = readExternalBenchmark(join(home(), 'benchmark-ranking.csv'))
    return computeModelRanking({
      now: Date.now(),
      query,
      tasks: this.evalLedger.allTasks(),
      customWeights: this.evalLedger.customWeights(),
      runOuts: this.usage.runOuts(() => true),
      settings: this.settings,
      host: HOST,
      spaces: this.matrixSpaces(),
      ...(externalBench.size ? { externalBench } : {}),
    })
  }

  /** whether a catalog refresh is reading the CLIs now (refreshCatalog): two never run at once */
  private catalogReading = false

  /**
   * Reads each CLI's list now and observes it in the catalog (model-catalog.ts), returning what changed. On the main machine
   * only: a worker keeps no catalog. A CLI whose read fails is skipped and the others are still observed. A refresh while one
   * runs returns nothing, so the timer and a `model-catalog` with refresh never read the CLIs twice at once. What changed that
   * the operator should hear of goes to the home chat (catalogReport).
   */
  async refreshCatalog(now = Date.now(), read: (kind: string) => Promise<CliModels | undefined> = refresh): Promise<CatalogEvent[]> {
    if (BOX || this.catalogReading) return []
    this.catalogReading = true
    try {
      const events: CatalogEvent[] = []
      for (const kind of SCOPED_CLIS) {
        const c = await read(kind).catch(() => undefined)
        if (c) events.push(...this.catalog.observe(kind, [...c.models, ...(c.others ?? [])], now))
      }
      this.catalogReport(newsOf(events, (key) => this.catalogUse(key)))
      this.policy.sample(
        now,
        this.engine.runs().map((r) => r.key),
      )
      this.policyTell(now)
      return events
    } finally {
      this.catalogReading = false
    }
  }

  /** where the settings name a model key now, in words (the Models table's slots): three places at most, then how many more,
   *  for the catalog's news (newsOf) */
  private catalogUse(key: string): string[] {
    const places = configuredOf(this.settings, this.matrixSpaces())
      .filter((x) => x.key === key)
      .map((x) => `${ROLE_OWNER[x.role]} ${x.n === 0 ? 'primary' : `backup ${x.n}`} in ${x.space}`)
    return places.length > 3 ? [...places.slice(0, 3), `and ${places.length - 3} more`] : places
  }

  /** the catalog's news as a card in the home space's chat, each as a scheduled profile's line is (profileReport); an ended model
   *  also raises an alert, so the end is seen once and not only in the chat */
  private catalogReport(news: CatalogNews[]) {
    if (!news.length) return
    const home = placeId.home()
    for (const n of news) {
      const id = `model-catalog:${randomUUID().slice(0, 8)}`
      this.chats.post(home, { id, card: { id, text: n.text } })
      if (n.kind === 'ended')
        this.alert({
          id: randomUUID(),
          from: 'Shepherdr',
          title: clip(`${n.keys[0]} ended`, TITLE_MAX),
          body: clip(n.text, BODY_MAX),
          go: { place: home, focus: id },
          tag: `model-catalog:${n.keys[0]}`,
        })
    }
    if (this.watched.includes(home)) this.emit('chat', home)
    this.emit('snapshot')
  }

  /** the model policy's proposals the chat was not told of yet, as one card in the home chat (the catalog's news is said the same
   *  way). No alert: a proposal is the human's to decide, and the card says where it is */
  private policyTell(now: number) {
    const news = this.policy.fresh(now)
    if (!news.length) return
    const home = placeId.home()
    const id = `model-policy:${randomUUID().slice(0, 8)}`
    this.chats.post(home, { id, card: { id, text: policyNewsWords(news) } })
    if (this.watched.includes(home)) this.emit('chat', home)
    this.emit('snapshot')
  }

  /** whether a model's provider has room for one more run on this machine: its entry in models.maxAtOnce counts the runs of that provider
   *  the caps count (engine.runs). A provider with no entry always has room, and a blocked one (0) never does */
  private testRoom(key: string): boolean {
    const provider = providerOfKey(key.toLowerCase())
    const cap = this.settings.maxAtOnce().find((e) => e.pattern === provider)
    if (!cap) return true
    return this.engine.runs().filter((r) => providerOfKey(r.key.toLowerCase()) === provider).length < cap.max
  }

  /** one model's test through the runner, with its key shown as the one under test, and its result kept. A runner that throws is a
   *  no answer (retried after an hour), so one broken run cannot hold the head of the queue for ever */
  private async runTest(key: string, h: Harness, run: (h: Harness) => Promise<ModelTest>): Promise<{ test: ModelTest; record: TestRecord }> {
    this.testKey = key
    try {
      const test = await run(h).catch(
        (e: unknown): ModelTest => ({ result: 'no-answer', why: `the test threw: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200), ms: 0, exercise: EXERCISE_VERSION }),
      )
      return { test, record: this.tests.record(key, test, Date.now()) }
    } finally {
      this.testKey = undefined
    }
  }

  /** the queue of model tests (model-tests.ts): the policy's free models that are due, in the queue's order, at most TESTS_PER_TICK a call,
   *  one at a time, each only for a provider with room under its cap. Nothing on a worker, and nothing unless the policy is in suggest mode
   *  and models.policy.test is on. A provider that answers with a limit is not asked again in this call. A pass tells the policy's news
   *  at once. A call while one runs returns nothing: the timer's read and the human's run never test two at once */
  async testModels(now = Date.now(), run: (h: Harness) => Promise<ModelTest> = this.testRunner): Promise<{ key: string; test: ModelTest }[]> {
    if (BOX || this.testing || !testsOn(this.settings)) return []
    this.testing = true
    const done: { key: string; test: ModelTest }[] = []
    const stopped = new Set<string>()
    try {
      for (const m of this.policy.testCandidates(now)) {
        if (done.length === TESTS_PER_TICK) break
        const provider = providerOfKey(m.key.toLowerCase())
        const entry = this.catalog.entry(m.key)
        if (!entry || stopped.has(provider) || !this.tests.due(m.key, now) || !this.testRoom(m.key)) continue
        const { test } = await this.runTest(m.key, { kind: entry.kind, model: entry.id }, run)
        done.push({ key: m.key, test })
        if (test.result === 'no-answer' && limitWhy(test.why)) stopped.add(provider)
      }
      if (done.some((d) => d.test.result === 'pass')) {
        this.policyTell(Date.now())
        this.emit('snapshot')
      }
      return done
    } finally {
      this.testing = false
    }
  }

  /** `model-test-run`: the human's own test of one model now. It ignores due, the queue's two models a call and the provider's room, and shares
   *  the one-at-a-time guard with the queue. Only a model the admit patterns of models.policy.admit name is tested, whatever the mode */
  async testOneModel(key: string, run: (h: Harness) => Promise<ModelTest> = this.testRunner): Promise<{ ok: true; key: string; record: TestRecord } | { ok: false; error: string }> {
    if (BOX) return { ok: false, error: TESTS_ON_MAIN }
    if (this.testing) return { ok: false, error: TEST_BUSY }
    const entry = this.catalog.entry(key)
    if (!entry) return { ok: false, error: NO_SUCH_MODEL }
    const admit = this.settings.pick(POLICY_ADMIT_KEY, 'machine').value
    const parsed = parseAdmit(admit)
    if (!parsed.ok || !parsed.patterns.some((p) => matchesKey(p, key)))
      return { ok: false, error: `Tests are for the models models.policy.admit names (${admit.trim()}): a Claude Code, an Antigravity or a local model is not tested.` }
    this.testing = true
    try {
      const { test, record } = await this.runTest(key, { kind: entry.kind, model: entry.id }, run)
      if (test.result === 'pass') this.policyTell(Date.now())
      this.emit('snapshot')
      return { ok: true, key, record }
    } finally {
      this.testing = false
    }
  }

  /** the model tests as the screen and `shepherdr models test` read them: whether the queue runs, the model under test, the models in the
   *  queue and the records. A worker keeps none, so it answers the view with the queue off */
  testsNow(now = Date.now()): ModelTestsView {
    return testsView({
      on: !BOX && testsOn(this.settings),
      running: this.testKey,
      queue: BOX ? [] : this.policy.testCandidates(now).map((m) => m.key),
      records: BOX ? {} : this.tests.all(),
      label: (key) => this.catalog.entry(key)?.label ?? key,
      at: now,
    })
  }

  /** turns the tasks that finished before the evaluation ledger existed into its records, once per start: the engine's
   *  records, the gate ledger and the usage ledger hold everything a row needs */
  private backfillEvals() {
    const gates: BackfillGate[] = this.evalLedger.readGateLedger(join(home(), 'gates'))
    const agents: Record<string, BackfillAgent> = {}
    for (const [chat, r] of Object.entries(this.agents.records))
      agents[chat] = { kind: r.kind, ...(r.model ? { model: r.model } : {}), ...(r.effort ? { effort: r.effort } : {}), ...(r.started !== undefined ? { started: r.started } : {}) }
    const tasks: BackfillTask[] = this.engine.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      space: t.project.split(':')[2] ?? '~',
      created: t.created,
      ...(t.doneAt !== undefined ? { doneAt: t.doneAt } : {}),
      ...(t.reportedAt !== undefined ? { reportedAt: t.reportedAt } : {}),
      ...(t.merged !== undefined ? { merged: t.merged } : {}),
      ...(t.closed !== undefined ? { closed: t.closed } : {}),
      reviews: t.reviews ?? 0,
      rebaseReviews: t.rebaseReviews ?? 0,
      lostReviews: t.lostReviews ?? 0,
      reviewsAdded: t.reviewsAdded ?? 0,
      ...(t.reviewed ? { reviewed: t.reviewed.map((r) => ({ round: r.round, at: r.at, reviewer: { kind: r.reviewer.kind, model: r.reviewer.model, effort: r.reviewer.effort } })) } : {}),
      ...(t.reviewer ? { reviewer: t.reviewer } : {}),
      ...(t.unreviewed ? { unreviewed: true } : {}),
      ...(t.stalled ? { stalled: true } : {}),
      ...(t.trouble ? { trouble: t.trouble } : {}),
      ...(t.tookOver ? { tookOver: { from: t.tookOver.from, why: t.tookOver.why } } : {}),
      ...(t.onBackup ? { onBackup: true } : {}),
      ...(t.agent ? { agent: t.agent } : {}),
    }))
    this.evalLedger.backfill({ tasks, agents, gates, chatUsage: (chat) => this.usage.chatUsage(chat), adviceChats: this.advices.counts() })
  }

  /** this machine's settings and the levels of its table, as the two writes that reach several levels read them */
  private chainSite() {
    return { settings: this.settings, machine: { host: HOST, name: NAME }, spaces: this.matrixSpaces() }
  }

  /** a role's chain was written (a move, an insert, a remove, a reset, the default or a replaced model): what reads the
   *  chains is dropped or looked at again, and the screens read the settings anew */
  private chainWritten(roles: string[]) {
    this.dropViews()
    // (a priority's chain for the tasks' agents is `task.high`…: its primary is read as a task's own is, by settingChanged)
    if (roles.some((r) => r === 'task' || r === 'coordinator' || r.startsWith('task.'))) {
      this.reconcileReturns()
      this.refreshGoingBack()
      this.engine.release()
      for (const k of this.watched) this.emit('chat', k)
    }
    this.emit('snapshot')
  }

  /** what Models → Available models reads: the settings, the table's places, and the model of each agent running now */
  private availableInput() {
    const running = Object.values(this.agents.records)
      .filter((r) => this.agents.status(r.key) !== 'gone')
      .map((r) => keyOf(r.kind, r.model))
    return { settings: this.settings, host: HOST, spaces: this.matrixSpaces(), running }
  }

  /** Settings → Models → Summary and Settings → Models → Limits & usage: the providers and models, what runs and waits, the usage and
   *  run-outs, the warnings. Both read it from the same inputs: a provider or model a cap entry names shows even with no
   *  agent or usage yet, and a capped model shows even where opencode.models filters it out of the menus */
  private summaryNow(): ModelsSummary {
    const patterns = entryPatterns(
      this.settings,
      this.matrixSpaces().map((x) => x.key),
    )
    return modelsSummary(this.summaryInput(patterns.map(providerOf), patterns))
  }

  /** the inputs the summary (models-summary.ts) and the Limits page read, built once so the two agree: this machine's
   *  table, what runs and waits now, the usage, the return watch and the quotas. `providers`: providers that show even with
   *  nothing else (a provider a cap entry names) */
  private summaryInput(providers: string[] = [], capped: string[] = []): SummaryInput {
    const spaces = this.matrixSpaces()
    const rows = modelsMatrix(this.settings, { host: HOST, name: NAME }, spaces).rows.map((r) => r.id)
    const agents: LiveAgent[] = Object.values(this.agents.records).map((r) => ({ key: r.key, kind: r.kind, model: r.model, status: this.agents.status(r.key) }))
    const tasks: TaskFact[] = this.engine.tasks.map((t) => ({
      id: t.id,
      space: t.project.split(':')[2] ?? '~',
      // an archived task no longer waits or reviews, but its agent chat still belongs to its space's usage line
      status: t.archived ? 'archived' : this.engine.statusOf(t),
      ...(t.archived ? {} : { agent: t.agent, reviewer: t.reviewer }),
    }))
    const watch = this.returns.list().map((o) => ({ key: keyOf(o.primary.kind, o.primary.model), back: o.back, ok: o.ok, resetAt: o.resetAt, at: o.at }))
    const now = Date.now()
    // what counts toward models.maxAtOnce now, and the entry each task held for a model's cap waits for
    const runs = this.engine.runs().map((r) => ({ key: r.key, space: r.space }))
    const held = this.engine.heldTasks()
    const heldBy = held.filter((t) => t.held?.why === 'model' || t.held?.why === 'blocked').flatMap((t) => this.engine.waitingFor(t))
    return {
      now,
      settings: this.settings,
      host: HOST,
      spaces,
      rows,
      usage: this.usage,
      agents,
      tasks,
      watch,
      quota: this.quotas.summary(now),
      runs,
      heldBy,
      held: held.length,
      providers,
      capped,
      quotaHold: (key, spaceKey) => this.quotaAt(key, { space: spaceKey }),
      quotaLast: (spaceKey) => switchLastOf(this.settings.get('quota.switchLast', spaceKey)),
    }
  }

  /** Settings → Models → Limits & usage (limits-view.ts): every limit of this machine at its levels with the numbers now, the spaces' and the
   *  providers' caps, and what each provider used. Read only: a cell's write is the setting action at its place. What waits is
   *  not here but in the Queue tab's own view (queueNow): a tab reads only what it draws, and the part that costs is the summary.
   *
   *  One build serves every screen that has the page open for LIMITS_KEPT ms: a busy hour pushes several snapshots a second. A
   *  setting change, or a held line that changed, drops it at once (dropViews, and the stamp below); the build is a pass of
   *  the stall watch (`limits-view`), so a slow one is named. The period its Requests column covers is part of that key: a page
   *  asking for another one gets its own build. */
  private limitsNow(period: UsagePeriod = { kind: 'all' }): LimitsView {
    const now = Date.now()
    const held = this.engine.heldStamp()
    // a few views are kept, each by its period and the held stamp of the moment it was built: a phone on Today and a desktop
    // on the last 35 days ask for their own again and again, and neither evicts the other's
    const live = this.limitsKept.filter((k) => k.at >= now - LIMITS_KEPT && k.held === held)
    this.limitsKept = live
    const key = JSON.stringify(period)
    const kept = live.find((k) => k.key === key)
    if (kept) return kept.view
    const view = this.stall.run('limits-view', () => this.buildLimits(now, period))
    this.limitsBuilds++
    this.limitsKept = [...live, { at: now, key, held, view }].slice(-LIMITS_VIEWS)
    return view
  }

  /** the Limits & usage view and the Queue view are dropped: what they read changed, and neither waits for its interval */
  private dropViews() {
    this.limitsKept = []
    this.queueKept = undefined
  }

  /** what the Limits & usage tab's Requests column covers: the period as the page asked for it, worked out on this machine's
   *  clock (Settings' time zone) inside the ledger's 35 days. A period this version does not read is all of what is kept */
  private rangeOf(period: UsagePeriod, now: number): SummaryRange {
    const zone = this.settings.zone()
    const w = usageWindow(period, now, zone)
    return { period, words: periodWords(period, zone, now), first: w.first, last: w.last, from: w.from, to: w.to }
  }

  /** the view built from this machine now: the one read limitsNow serves until it is dropped. `period` is what its Requests
   *  column covers, worked out on this machine's clock (Settings' time.zone) inside the ledger's window */
  private buildLimits(now: number, period: UsagePeriod = { kind: 'all' }): LimitsView {
    const spaces = this.matrixSpaces()
    const matrix = modelsMatrix(this.settings, { host: HOST, name: NAME }, spaces)
    const summary = this.summaryNow()
    const workingIn = Object.fromEntries(spaces.map((x) => [x.key, this.engine.workingIn(x.key)]))
    const range = this.rangeOf(period, now)
    return limitsView({
      now,
      settings: this.settings,
      host: HOST,
      machineName: NAME,
      matrix,
      summary,
      usage: this.usage,
      range,
      period: { from: range.from, to: range.to },
      runs: this.engine.runs().map((r) => ({ key: r.key, space: r.space, role: r.role, ...(r.role === 'task' && r.id ? { id: r.id } : {}) })),
      held: this.engine.heldSpaces().map((space) => ({ space })),
      working: this.engine.working(),
      waitingOnYou: this.engine.waitingOnYou(),
      workingIn,
      sample: this.health.last,
      herdr: this.agents.reachable,
      known: knownOf(matrix, summary),
    })
  }

  /** Settings → Models → Queue (limits-view.ts queueView): every task that has not started or waits to go on, and why. Kept and
   *  dropped as the Limits view is (one build serves every screen with the page open), and a pass of the stall watch of its own
   *  (`queue-view`). It reads the engine's line and the queue only, never the summary: the usage of every provider and model is
   *  what makes the Limits & usage view slow (one pass of it takes most of that view's time). */
  private queueNow(): QueueView {
    const now = Date.now()
    const held = this.engine.heldStamp()
    const kept = this.queueKept
    if (kept && kept.held === held && now - kept.at < LIMITS_KEPT) return kept.view
    const view = this.stall.run('queue-view', () => this.buildQueue(now))
    this.queueBuilds++
    this.queueKept = { at: now, held, view }
    return view
  }

  /** the caps entry at 0 that holds a task held as blocked, and the level it is set at — for the Queue's own Unblock. None when
   *  what holds it is not a 0 (a model off the available list, one kept for a priority) */
  private blockedEntryOf(spaceKey: string, c: Choice<unknown>): HeldFact['blockedEntry'] {
    const zero = 'wait' in c ? (c.wait as Blocked<unknown>[]).find((b) => b.why === 'blocked' && !b.unavailable && !b.kept && !!b.cap) : undefined
    // (a unit test: the block a task is held by, at its level, on the settings as they are)
    return zero?.cap ? unblockOfEntry(this.settings, this.places.shownName(spaceKey), spaceKey, zero.name) : undefined
  }

  /** the Queue view built from this machine now: the one read queueNow serves until it is dropped */
  private buildQueue(now: number): QueueView {
    const spaces = this.matrixSpaces()
    const matrix = modelsMatrix(this.settings, { host: HOST, name: NAME }, spaces)
    const workingIn = Object.fromEntries(spaces.map((x) => [x.key, this.engine.workingIn(x.key)]))
    // the engine's line, computed once: the held groups and each row's words read it from here
    const line = this.engine.startLine(now)
    const held = line.order.map((t): HeldFact => {
      const key = this.places.space(t.project)?.name ?? '~'
      const why = t.held!.why
      const c = why === 'model' || why === 'blocked' ? this.engine.taskChoice(t) : undefined
      const full = c && 'wait' in c ? c.wait.find((b) => b.why !== 'out' && b.why !== 'quota' && b.cap) : undefined
      const quota = c && 'wait' in c && !full ? c.wait.find((b) => b.why === 'quota') : undefined
      const cap = why === 'space' || why === 'spaceZero' ? this.engine.spaceCap(t) : undefined
      // the 0 in the caps that holds it, and where it is set: a group of tasks held by the same entry gets its Unblock
      const blockedEntry = why === 'blocked' && c && 'wait' in c ? this.blockedEntryOf(key, c) : undefined
      return {
        id: t.id,
        space: key,
        spaceName: this.places.shownName(key),
        why,
        words: this.engine.holdLine(t, line),
        ...(blockedEntry ? { blockedEntry } : {}),
        ...(firstInLine(t) ? { priority: true } : {}),
        ...(raisedLevelOf(t.priorityLevel) ? { level: raisedLevelOf(t.priorityLevel) } : {}),
        ...(why === 'blocked' && c && 'wait' in c
          ? {
              blockedBy: {
                zero: c.wait.some((b) => !b.unavailable && !b.kept),
                unavailable: c.wait.some((b) => b.unavailable),
                kept: c.wait.some((b) => b.kept),
                ...(c.wait.some((b) => b.noModels) && c.wait.every((b) => !b.unavailable || b.noModels) ? { noModels: true as const } : {}),
              },
            }
          : {}),
        ...(full?.cap ? { entry: { name: patternName(full.name), count: full.cap.count, max: full.cap.max } } : cap ? { entry: { name: cap.shown, count: cap.working, max: cap.max } } : {}),
        ...(quota?.quota ? { quota: { name: patternName(quota.name), words: `${quotaWords(quota.quota)}${untilWords(quota.quota)}` } } : {}),
      }
    })
    const advisor = this.advices.waiting().flatMap((r) => {
      if (r.consult) return [{ chat: r.chat, words: `the coordinator of ${this.places.nameOf(r.chat) ?? r.chat} asks: ${r.consult.question.title}` }]
      const x = this.advisable(r.chat).find((y) => y.qid === r.question)
      return x ? [{ chat: r.chat, ...(r.chat.includes('/') ? { task: r.chat.split('/')[0] } : {}), words: `${x.asker} asks: ${x.q.title}` }] : []
    })
    const reviews = this.engine.reviewWaits().map((r) => ({ task: r.id, space: this.places.shownName(r.space), words: `Waits for a reviewer: ${r.words}` }))
    return queueView({
      now,
      settings: this.settings,
      host: HOST,
      matrix,
      held,
      working: this.engine.working(),
      workingIn,
      sample: this.health.last,
      herdr: this.agents.reachable,
      advisor,
      reviews,
      queue: this.engine.queueWaiters(now),
    })
  }

  /* ---------- unread ---------- */

  /** a coordinator's chat may have something new: it shows unread, and a new message buzzes where its place's Notify is
   *  All (app.ts asks shared/alerts.ts notifies); a card about a task does not, the task's own alert says it. A task's
   *  chat counts for nothing here: its row shows its status, and its alerts follow no Notify */
  private fresh(key: string) {
    if (key.includes('/')) return
    const n = this.chats.newest(key)
    if (!n || !this.unread.saw(key, n.at)) return
    this.emit('snapshot')
    // what the first look after a restart finds came before
    if (n.at < this.born || n.card) return
    this.alert({ id: randomUUID(), from: 'Shepherdr', title: clip(this.chatName(key), TITLE_MAX), body: clip(n.text || 'New message', BODY_MAX), go: { place: key }, message: true })
  }

  /* ---------- names ---------- */

  chatName(key: string) {
    if (key.includes('/')) {
      const [id, role] = key.split('/')
      return `${id} ${role.toLowerCase()}`
    }
    if (this.placesNow) return this.placesNow.find((p) => p.chat === key)?.name ?? key
    // resolve directly from places / peers without calling listed(), which computes status() and asks() across every chat
    if (!this.places) return this.placeList().find((p) => p.chat === key)?.name ?? key
    const local = this.places.shown().find((p) => p.id === key)?.name
    if (local) return local
    for (const l of this.peers?.list() ?? []) {
      const theirs = (l.snap?.places ?? [{ id: placeId.home(l.rec.machine), name: 'home', chat: placeId.home(l.rec.machine) }]).map((p) => ({ ...p }))
      if (!theirs.some((p) => p.chat === key)) continue
      for (const p of theirs) {
        const want = this.places.names[p.id] && slugify(this.places.names[p.id])
        if (want && !theirs.some((x) => x !== p && x.name === want)) p.name = want
      }
      const hit = theirs.find((p) => p.chat === key)
      if (hit) return hit.name
    }
    return key
  }

  /** another machine's alert about its coordinator says the name the human gave the place: that machine knows only its own */
  private renamed(a: Alert): Alert {
    const name = !a.go.task && this.places.names[a.go.place]
    const was = name && this.peers?.owner(a.go.place)?.snap?.places.find((p) => p.id === a.go.place)?.name
    return was && a.title.startsWith(was) ? { ...a, title: clip(name + a.title.slice(was.length), TITLE_MAX) } : a
  }

  private placeList(): Place[] {
    return this.placesNow ?? this.listed().places
  }

  /** the places list of the snapshot being made (snapshot() is synchronous): the names it reads by the hundred — one
   *  per artifact, need and chat — come from that one list instead of each building it again, restart hints and all */
  private placesNow?: Place[]

  /** every space and every machine, as the sidebar shows them: this machine's, then the others' as they last showed
   *  themselves (just after a start, while they connect, as before it), the names the human gave them, in their order */
  private listed(line?: StartLine): { places: Place[]; machines: Machine[]; sections: Section[] } {
    const ts = this.engine.tasks
    let asks: Record<string, string> | undefined
    const asksMap = () => (asks ??= this.asks())
    const status = (ids: string[], coord: string[]): Place['status'] => {
      const mine = ts.filter((t) => ids.includes(t.project) && !t.archived).map((t) => this.engine.statusOf(t))
      if (mine.includes('need') || ids.some((id) => asksMap()[id])) return 'need'
      if (mine.includes('ready')) return 'ready'
      if (mine.includes('work') || mine.includes('merging') || coord.some((k) => this.agents.status(k) === 'working')) return 'work'
      return 'idle'
    }
    const peers = this.peers?.list() ?? []
    const up = this.agents.reachable
    const machines: Machine[] = [
      {
        id: placeId.machine(),
        machine: HOST,
        name: NAME,
        status: up ? 'idle' : 'off',
        unreachableSince: up ? undefined : clock(this.agents.lastReach),
        health: this.healthView(line),
        herdrDown: up ? undefined : clock(this.agents.lastReach),
      },
    ]
    const places: Place[] = this.places.shown().map(({ id, name, space }) => ({
      id,
      name,
      machine: HOST,
      ...(space ? {} : { home: true }),
      // what its lists show: a home space its machine's, the main machine's every machine's
      level: space ? 2 : peers.length ? 0 : 1,
      status: space
        ? status([id], [id])
        : status(
            this.places.spaces.map((p) => placeId.space(p.name)),
            [id],
          ),
      mode: this.places.mode(id),
      chat: id,
      ...(space ? { githubRemote: !!space.github } : {}),
      // Autopilot's Run now: this machine's own places only (another machine's wakes its own)
      ...(this.runNow(id) ? { runNow: this.runNow(id) } : {}),
      // herdr gone: this machine's chats say so plainly
      ...(up ? {} : { herdrDown: clock(this.agents.lastReach) }),
      // a coordinator Settings moved away from: what the places list's "Restart n coordinators" counts
      ...(this.restartHintOf(id) ? { restart: true } : {}),
    }))
    for (const l of peers) {
      const m = l.snap?.machines?.find((x) => x.machine === l.rec.machine) ?? { id: placeId.machine(l.rec.machine), machine: l.rec.machine, name: l.rec.machine, status: 'idle' as const }
      const away = !l.reachable ? (l.connecting ? { connecting: true } : { status: 'off' as const, unreachableSince: clock(l.down ?? l.rec.lastSeen) }) : {}
      machines.push({ ...m, ...away })
      // a machine never reached yet still has its home space, to come back to
      const theirs = l.snap?.places ?? [
        { id: placeId.home(l.rec.machine), name: 'home', machine: l.rec.machine, home: true, level: 1 as const, status: 'off' as const, mode: 'regular' as const, chat: placeId.home(l.rec.machine) },
      ]
      for (const p of theirs) places.push({ ...p, mode: asMode(p.mode) ?? 'regular', ...(p.home ? { level: 1 as const } : {}), ...away, runNow: undefined })
    }
    // the names the human gave them: a space's by the space rules (another on its machine with it keeps its own)
    for (const m of machines) {
      if (this.places.names[m.id]) m.name = this.places.names[m.id]
      if (this.places.emojis[m.id]) m.emoji = this.places.emojis[m.id]
      else delete m.emoji
    }
    for (const p of places) {
      const want = this.places.names[p.id] && slugify(this.places.names[p.id])
      if (want && !places.some((x) => x !== p && x.machine === p.machine && x.name === want)) p.name = want
    }
    return sortPlaces(places, machines, this.places.order, this.places.sections)
  }

  /** another machine's task, as it last showed itself, for a task queued after it */
  private peerTask(machine: string, id: string) {
    const l = this.peers?.list().find((x) => x.rec.machine.toLowerCase() === machine.toLowerCase())
    if (!l) return 'unknown' as const
    if (!l.reachable) return 'away' as const
    return l.snap?.tasks.find((t) => t.id.toUpperCase() === id.toUpperCase() && t.place.startsWith(`p:${l.rec.machine}:`))
  }

  /** open coordinator questions by place: a choice card not answered yet, or the CLI's own menu (a permission) it waits on */
  asks(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const p of [placeId.home(), ...this.places.spaces.map((x) => placeId.space(x.name))]) {
      // the same card-closing rule Needs you and the alert command read, not the posted log: a relay closes the card
      const open = this.chats.openAskId(p)
      if (open) out[p] = open
      // stopped on a start's screen of its own (start.ts): it waits on you as a menu does
      else if (this.chats.startMenuUp(p)) out[p] = menuId(p, this.chats.menu(p)!)
      else if (this.agents.status(p) === 'blocked') out[p] = 'blocked'
    }
    return out
  }

  /**
   * Everything waiting on the human, oldest first, each once: a coordinator's open card (a question it asked, a start
   * stopped on a screen of its own) or the menu its CLI blocks on, and every task that needs you, with its cards or
   * with what it waits with. Read from the original chats only: a card forwarded to a space must never count twice.
   * The Needs you view lists these and every count counts these, so a number and its list always agree.
   */
  /** only: one chat's needs alone (the advisor's look at a chat), without a look at every task */
  private needs(only?: string): Need[] {
    const out: Need[] = []
    const built = new Map<string, Chat>()
    const chatOf = (chat: string) => built.get(chat) ?? built.set(chat, this.chats.chat(chat)).get(chat)!
    // open cards from the raw log (SHE-56): no full chat build for the map, the cached chat serves only a coordinator's
    // last-said lookup below
    const open = (chat: string) => new Map(this.chats.openCardsQuick(chat).map((m) => [m.question.id, m]))
    // a coordinator: the cards it asked that still wait, then the CLI's own menu, then a menu nobody reads
    for (const p of [placeId.home(), ...this.places.spaces.map((x) => placeId.space(x.name))]) {
      if (only && p !== only) continue
      const log = this.chats.log(p)
      const cards = open(p)
      const blocked = this.agents.status(p) === 'blocked'
      const ids = coordinatorRequestIds([...cards.keys()], log.answers, blocked)
      for (const id of ids) {
        const message = cards.get(id) ?? log.posted.find((x) => x.question?.id === id)
        const question = message && 'question' in message ? message.question : undefined
        const text = 'The terminal is waiting for you'
        // its CLI's own menu is drawn anew on every look (its message says now), and a menu nobody reads names no time:
        // when its agent last said anything (0: before this screen knew)
        const last = chatOf(p).messages.findLast((m) => m.who === 'agent' && (m.text || m.file))?.at ?? 0
        const at = message && !question?.terminal ? (message.at ?? last) : last
        out.push({ id, chat: p, place: p, at, ...(question ? { question } : { text }) })
      }
    }
    // a task that needs you: one need per card it waits on, else one for what it waits with
    for (const t of this.engine.tasks) {
      if ((only && only !== `${t.id}/Agent`) || t.archived || this.engine.statusOf(t) !== 'need') continue
      const key = `${t.id}/Agent`
      const cards = [...open(key).values()]
      const menu = this.chats.startMenuUp(key) && !cards.length ? this.chats.menu(key) : undefined
      if (menu)
        out.push({
          id: menuId(key, menu),
          chat: key,
          place: t.project,
          task: t.id,
          at: t.updated,
          question: {
            id: menuId(key, menu),
            kind: 'Form',
            title: menu.title,
            screen: menu.screen,
            terminal: true,
            noNote: true,
            multi: menu.multi,
            reject: menu.reject,
            choices: menu.choices.map((label, i) => ({ label, description: menu.descriptions?.[i] })),
            to: t.id,
            asks: 'Its screen waits',
            noDismiss: true,
          },
        })
      else if (cards.length) for (const m of cards) out.push({ id: m.question.id, chat: key, place: t.project, task: t.id, at: m.question.terminal || !m.at ? t.updated : m.at, question: m.question })
      // a plain question or a failed start has no card: its row says what it waits with
      else out.push({ id: 'attention', chat: key, place: t.project, task: t.id, at: t.updated, text: this.engine.subOf(t, 'need') })
    }
    return out.sort((a, b) => a.at - b.at)
  }

  /** the Everywhere defaults, for the other machines (they keep a copy) */
  everywhere() {
    return this.settings.everywhere()
  }

  /* ---------- reading ---------- */

  snapshot(): Snapshot {
    // the line held tasks start in: one computation for the whole snapshot, however many held rows it draws
    const line = this.engine.startLine()
    const { places, machines, sections } = this.listed(line)
    this.placesNow = places
    try {
      const peers = this.peers?.list() ?? []
      const automations: Snapshot['automations'] = Object.fromEntries(places.map((p) => [p.id, this.automations.view(p.id, this.settings.zone())]))
      const asks = this.asks()
      const needs = [...this.needs(), ...peers.flatMap((l) => l.snap?.needs ?? [])].sort((a, b) => a.at - b.at)
      // the same needs by chat, for plugins and older machines that read the field it replaced
      const attentionRequests: Record<string, string[]> = {}
      for (const n of needs) (attentionRequests[n.chat] ??= []).push(n.id)
      for (const l of peers) {
        Object.assign(automations, l.snap?.automations ?? {})
        Object.assign(asks, l.snap?.asks ?? {})
      }
      return this.withSecrets({
        name: 'Shepherdr',
        host: HOST,
        places,
        machines,
        tasks: [
          ...this.engine.tasks
            .filter((t) => this.places.space(t.project))
            .map((t) => ({ ...this.engine.view(t, line), ...(this.browsers && !ended(t) ? { browser: t.stopped ? STOPPED : this.browsers.status() } : {}) })),
          ...peers.flatMap((l) => l.snap?.tasks ?? []),
        ],
        automations,
        artifacts: [...Object.values(this.artifacts.list).map((a) => this.artifactView(a)), ...peers.flatMap((l) => l.snap?.artifacts ?? [])].sort((a, b) => b.at - a.at),
        asks,
        needs,
        attentionRequests,
        last: Object.assign({}, ...peers.map((l) => l.snap?.last ?? {}), this.unread.last),
        read: this.unread.read,
        sections,
        settings: this.settings
          .sections(
            this.devices(),
            [
              { name: NAME, state: `${BOX ? `Run from the main machine over SSH (${BOX.target})` : 'Main'} · ${this.agents.reachable ? 'reachable' : 'herdr not answering'}` },
              ...(this.peers?.rows() ?? []),
            ],
            pluginSection(),
            HOST,
            ['~', ...this.places.spaces.map((p) => p.name)],
            NAME,
            (id) => this.heartbeats.read(id, this.roleOf(id)),
            this.pushWarnings(),
          )
          .concat(
            this.places.spaces.map((p) => {
              const id = placeId.space(p.name)
              this.engine.taskIds.ensure(id, p.key)
              const seq = this.engine.taskIds.get(id)
              return taskIdsSection(id, HOST, seq.prefix, seq.last + 1)
            }),
          )
          .concat(this.places.spaces.map((p) => repositorySection(placeId.space(p.name), HOST, p.base)))
          .concat(peers.flatMap((l) => (l.snap?.settings ?? []).filter((x) => x.machine === l.rec.machine))),
        user: this.user,
      })
    } finally {
      this.placesNow = undefined
    }
  }

  /** each level's Secrets page, after its other pages: the names kept there, never a value. The main machine's
   *  snapshot has them for every machine (the vault is its own); a worker's has none */
  private withSecrets(s: Snapshot): Snapshot {
    return BOX ? s : { ...s, settings: secretPages(s.settings, this.vault.names()) }
  }

  chatStatus(key: string): string {
    return this.agents.status(key)
  }

  chat(key: string): Chat | undefined {
    if (this.peers?.owner(key)) return this.peers.chat(key)
    // a GET /api/chat or a 'chat' emit is the operator reading it: keep its events through the next memory sweep
    this.chats.seen(key)
    const c = this.withAdvice({ ...this.chats.chat(key), restart: this.restartHintOf(key) })
    return key.includes('/') ? c : this.withAsks(c)
  }

  /** both wire forms of a chat built now (PERFC-03): a full one for a first watch, a reconnect or an older link peer,
   *  and the delta from what we last sent for screens that already hold a base. */
  chatUpdate(key: string, full: Chat): ReturnType<Chats['chatUpdate']> {
    return this.chats.chatUpdate(key, full)
  }

  /* ---------- the advisor ---------- */

  /** a chat whose open questions the advisor can take: their cards carry Ask the advisor (none asked yet, one set) */
  private withAdvice(c: Chat): Chat {
    // nothing open here: no need of any task to look at (a chat is drawn often, and a cold start draws hundreds)
    if (!openCards(c).length) return c
    const open = new Set(
      this.advisable(c.key)
        .filter((x) => x.need.question)
        .map((x) => x.qid),
    )
    if (!open.size) return c
    return { ...c, messages: c.messages.map((m) => (m.question && open.has(m.question.id) ? { ...m, question: { ...m.question, advise: true } } : m)) }
  }

  /**
   * The questions open for the human that the advisor can take: a choice card, the CLI's own question, a plan (only to
   * suggest), or a task's plain question in words — never a permission or a terminal's own screen, nor what waits for
   * other reasons (a provider's cut-off, a start that went wrong, a login). Only where an advisor is set for its space,
   * and not asked about already.
   */
  /** your alert command's look (wait-alerts.ts): every wait of Needs you on this machine, a coordinator's left out where its
   *  Notify is Off (a task's never), each in words when it is told. A question the advisor will take by itself gets first
   *  refusal: no alert while it is on it, one when it hands the question back or runs out of time (a stuck advisor never
   *  swallows an alert); what it answers tells nothing. A wait the human was told about that ends runs the done command. */
  tellWaits(now = Date.now()) {
    const command = this.settings.alertCommand()
    const needs = this.needs()
    const advisable = new Map(command ? this.advisable(undefined, true, needs).map((x) => [`${x.need.chat}:${x.need.id}`, x]) : [])
    const skipped: string[] = []
    const waits: Wait[] = needs
      .filter((n) => {
        if (n.task || this.settings.get(NOTIFY_KEY, this.spaceKey(n.chat)) !== 'Off') return true
        // a policy silence, not an end: never mark it done while the card is still open (wait-alerts.ts skipDone)
        skipped.push(`${n.chat}:${n.id}`)
        return false
      })
      .map((n) => {
        const key = `${n.chat}:${n.id}`
        const x = advisable.get(key)
        const rec = x ? this.advices.get(n.chat, x.qid) : undefined
        // a choice or a plain question the advisor will answer by itself holds the alert until it has had its turn,
        // then gets a margin so one that never finishes still tells. A plan, a permission and a question it handed
        // back (human), failed or left waiting for room are told as they always were (with its reason in the words).
        const pending = !!x && !x.q.plan && this.settings.advisorAfter(x.space) !== null && (!rec || rec.state === 'asking')
        return {
          key,
          ...(pending ? { after: this.settings.advisorAfter(x!.space)! + ADVISOR_MARGIN } : {}),
          words: () => this.waitWords(n, x, now, rec, pending),
          // read at the moment it ends, from the live advice record and chat: the advisor may have answered since the
          // last look, when this wait was still open
          ended: () => this.waitEnded(n, x?.qid),
          // a card still open while its task reads Working (a typed message holds the turn): keep the wait, never say
          // it ended or alert it twice when the task needs you again
          stillOpen: () => !!n.question && this.chats.openCardsQuick(n.chat).some((m) => m.question.id === n.question!.id),
        }
      })
    this.waitAlerts.look(waits, { command, after: this.settings.alertAfter(), doneCommand: this.settings.doneCommand(), skipDone: skipped }, now)
  }

  /** how a wait the human was told about ended, in words for the done command: the advisor's answer, a relay from
   *  another agent, a decline, or the human's own answer (a task that moved on says the same). Read now, not at the
   *  last look, and with the question id the advisor was asked about (the agent may have said more since a words ask). */
  private waitEnded(n: Need, qid?: string): string {
    const card = qid ?? n.question?.id ?? ''
    const rec = this.advices.get(n.chat, card)
    if (rec?.state === 'sent') return 'The advisor answered'
    const msgs = this.chats.chat(n.chat).messages
    if (msgs.some((m) => m.question?.id === card && m.question.dismissed)) return 'Dismissed'
    // a terminal prompt's Dismiss presses Esc, so its card is gone from the chat; its own line still says so
    if (msgs.some((m) => m.who === 'you' && /^Dismissed /.test(m.answered ?? ''))) return 'Dismissed'
    if (msgs.some((m) => m.who === 'peer' && (m.at ?? 0) > n.at)) return 'Answered by another agent'
    return 'Answered'
  }

  /** a wait in words for your alert command: what asks and what (its question, plan, menu or words), its space and task,
   *  and what the advisor is doing about it when it would answer by itself */
  private waitWords(n: Need, advisor: { space: string; q: AdviceQuestion } | undefined, now: number, rec?: AdviceRec, pending = false): { title: string; body: string } {
    const t = n.task ? this.engine.task(n.task) : undefined
    const space = t ? (this.places.space(t.project)?.name ?? t.project) : (this.spaceKey(n.chat) ?? n.chat)
    const place = space === '~' ? 'home' : this.places.shownName(space)
    const asked = n.question ? askText(t?.id ?? `${place}'s coordinator`, n.question) : { title: `${t?.id ?? `${place}'s coordinator`} · Needs you`, body: n.text ?? '' }
    let advice = ''
    if (advisor && !advisor.q.plan) {
      const after = this.settings.advisorAfter(advisor.space)
      if (rec?.state === 'human') advice = `The advisor left this to you: ${rec.advice?.human ?? 'it was not sure'} (${rec.advice?.by ?? 'the advisor'}).`
      else if (rec?.state === 'failed') advice = 'The advisor could not answer, so this waits for you.'
      else if (rec?.state === 'waiting') advice = 'The advisor waits for a free model, so this waits for you.'
      else if (pending || rec?.state === 'asking') advice = 'The advisor is answering this but has not finished; it may still take it.'
      else if (after !== null) advice = `If you don't answer, the advisor answers for you at ${clockWords(n.at + after, now, this.settings.zone())}.`
    }
    return { title: `Shepherdr · ${asked.title}`, body: [t ? `${place} · ${t.id}: ${t.title}` : `${place} · its coordinator`, asked.body, advice].filter(Boolean).join('\n') }
  }

  /** `includeAsked`: tellWaits still needs the advisor's context and record after a run, when advisable() would skip a
   *  question already asked (only a failed or waiting one is offered again by watchAdvice) */
  private advisable(only?: string, includeAsked = false, precomputed?: Need[]): { need: Need; qid: string; q: AdviceQuestion; space: string; cwd: string; asker: string; brief?: string }[] {
    const out: ReturnType<LiveSource['advisable']> = []
    for (const n of precomputed ?? this.needs(only)) {
      const t = n.task ? this.engine.task(n.task) : undefined
      const space = t ? this.places.space(t.project)?.name : this.spaceKey(n.chat)
      if (space === undefined || !this.settings.advisor(space)) continue
      const cwd = (t ? t.worktree : this.places.coordinator(n.chat)?.cwd) ?? this.places.space(n.place)?.path
      if (!cwd) continue
      const asker = t ? `${t.id}'s agent` : `the coordinator of ${this.places.nameOf(n.chat) ?? n.chat}`
      const brief = t ? `${t.title}\n\n${t.desc}`.trim() : undefined
      let q: AdviceQuestion
      let qid: string
      if (n.question) {
        const x = n.question
        // a permission, or a terminal's own screen: the human's alone; and the advisor's own suggestion, the human's to send
        if (x.id.startsWith('menu:') || x.id.startsWith('advice:') || x.terminal || x.screen) continue
        q = {
          kind: 'choice',
          title: x.title,
          choices: x.choices.map((c) => ({ label: c.label, description: c.description })),
          multi: x.multi,
          other: x.other,
          plan: x.kind === 'Plan' || x.id.startsWith('plan:'),
        }
        qid = x.id
      } else {
        // a task's plain question: its last words ask something, and nothing else holds it (a cut-off, a start, a login)
        if (!t || t.trouble || this.retries.get(n.chat)?.over || this.agents.status(n.chat) === 'blocked') continue
        const last = this.chats.lastReply(n.chat)
        const said = this.lastWords(n.chat)
        if (!last || !said || !askOf(last)) continue
        q = { kind: 'words', title: last.slice(-3000) }
        qid = `words:${said.id}`
      }
      const had = this.advices.get(n.chat, qid)
      // a failed one is asked again by hand; a waiting one goes on as soon as a harness of its chain has room (retryAdvice)
      if (had && !includeAsked && had.state !== 'failed' && had.state !== 'waiting') continue
      out.push({ need: n, qid, q, space, cwd, asker, brief })
    }
    return out
  }

  /** the questions that waited long enough for the human go to the advisor by themselves, oldest first, one at a time */
  async watchAdvice(now = Date.now()) {
    if (this.advising) return
    for (const x of this.advisable()) {
      const after = this.settings.advisorAfter(x.space)
      // a plan is never sent by itself: it waits for the human, who may ask for advice on it
      if (after === null || x.q.plan || now - x.need.at < after || this.advices.get(x.need.chat, x.qid)) continue
      await this.advise(x.need.chat, x.qid, true)
      return
    }
  }

  /** a chat's agent's last words, as the space's needs-you card shows them (alerts.ts lastReply): the same id either side */
  private lastWords(chat: string) {
    return this.chats.chat(chat).messages.findLast((m) => m.who === 'agent' && m.text && !m.card)
  }

  /** when a question was asked: a card Needs you reads, or the agent's plain words by their id */
  private askedAt(chat: string, qid: string): number | undefined {
    const card = this.chats.openCardsQuick(chat).find((m) => m.question.id === qid)
    return card?.at ?? (qid.startsWith('words:') ? this.chats.chat(chat).messages.find((m) => m.id === qid.slice(6) && m.who === 'agent')?.at : undefined)
  }

  /**
   * Has its asker moved on from a question? A turn is no sign of it: a coordinator is woken all day by Shepherdr's own
   * news (a task's card, a merge, a heartbeat) while its card still waits on you, and the news says so. It has when
   * something real came after the question: you or another agent wrote to it (what closes a card), it said more after
   * plain words (they are no longer its last), or in a turn that began after the question it asked another one (cards
   * asked together, in one turn, are all still open). Such a question goes to the human, not to an answer that would
   * arrive in a later context (SHE-201). Checked before the run starts (no lease or quota spent on a stale question) as
   * well as at the moment of sending, since a run may take eight minutes.
   */
  private askMovedOn(chat: string, qid: string): string | undefined {
    const at = this.askedAt(chat, qid)
    if (at === undefined) return undefined
    if (this.chats.closedSince(chat, at)) return 'its asker was written to since it asked'
    if (qid.startsWith('words:')) return this.lastWords(chat)?.id === qid.slice(6) ? undefined : 'its asker said more since it asked'
    const turn = this.chats.turnStartedAfter(chat, at)
    return turn !== undefined && this.advisable(chat, true).some((y) => y.qid !== qid && y.need.at >= turn) ? 'its asker asked something newer since it asked' : undefined
  }

  /** a question the advisor does not take: the human still has it, and the card says why */
  private leaveToHuman(chat: string, qid: string, why: string, by: string) {
    this.advices.set({ chat, question: qid, at: Date.now(), state: 'human', advice: { why, human: why, by } })
    this.adviceCard(chat, `The advisor leaves this to you: ${why} (${by}).`)
  }

  /**
   * Ask the advisor about one open question: its primary, then its backup where the primary can't run or answers nothing
   * that makes sense. A sure answer goes to the agent as the human's would, and the chat says it was the advisor's — at
   * once on the human's word (Ask the advisor), or once the question waited (auto), which also alerts. A plan only ever
   * gets a card the human sends or not. Unsure, or a question only the human decides: a card says so, and the question
   * waits for them.
   */
  /** note: the human's words for the advisor, when they chose Ask the advisor with a note */
  async advise(chat: string, qid: string, auto = false, note?: string): Promise<{ ok: boolean; error?: string }> {
    const x = this.advisable(chat).find((y) => y.qid === qid)
    if (!x) return { ok: false, error: this.advices.get(chat, qid) ? 'The advisor was asked about this already.' : 'This question no longer waits, or no advisor is set for its space.' }
    if (this.advising) return { ok: false, error: 'The advisor is answering another question; try again in a moment.' }
    // no run, lease or quota for a question whose asker has moved on: it goes to the human (SHE-201)
    const moved = this.askMovedOn(chat, qid)
    if (moved) {
      this.leaveToHuman(chat, qid, moved, 'Shepherdr')
      return { ok: true }
    }
    this.advising = true
    const before = this.advices.get(chat, qid)
    // a question that waited keeps the harnesses that gave no answer: they are not run again for it
    const tried = before?.state === 'waiting' ? [...(before.tried ?? [])] : []
    const rec: AdviceRec = { chat, question: qid, at: Date.now(), state: 'asking', ...(auto ? { auto } : {}), ...(tried.length ? { tried } : {}) }
    this.advices.set(rec)
    this.emit('chat', chat)
    try {
      const prompt = advisorPrompt({
        question: x.q,
        asker: x.asker,
        brief: x.brief,
        chat: recentChat(this.chats.chat(chat).messages, x.asker),
        folder: x.cwd,
        human: this.user,
        note: note?.trim() || undefined,
      })
      const ran = await this.runChain({ chat, qid, space: x.space, cwd: x.cwd, prompt, q: x.q, rec, tried, waited: before?.state === 'waiting' })
      const { advice, said } = ran
      if (!advice && ran.wait) {
        this.holdAdvice(rec, tried, ran.wait)
        return { ok: true }
      }
      if (!advice) {
        this.advices.set({ ...rec, state: 'failed' })
        // asked by the human: they hear it went wrong; by itself, the question simply goes on waiting for them
        if (!auto) this.adviceCard(chat, `The advisor couldn't answer: ${said || 'it gave no answer that fits the question'}`)
        return { ok: false, error: 'The advisor gave no answer.' }
      }
      if (advice.human) {
        this.advices.set({ ...rec, state: 'human', advice })
        this.adviceCard(chat, `The advisor leaves this to you: ${advice.human} (${advice.by})`)
        return { ok: true }
      }
      // still what its asker waits on? The run may have taken eight minutes: a coordinator may have settled the card,
      // or the asker may have had a turn since asking (SHE-201). Both checks are also made before the run starts.
      const moved = this.askMovedOn(chat, qid)
      if (moved) {
        this.leaveToHuman(chat, qid, moved, advice.by)
        return { ok: true }
      }
      const open = this.needs(chat).some((n) => n.question?.id === qid || (!n.question && qid.startsWith('words:')))
      if (!open) {
        this.advices.set({ ...rec, state: 'settled', advice, settledWhy: 'the question is no longer open' })
        this.adviceCard(chat, 'The advisor did not answer: the question is no longer open.')
        return { ok: true }
      }
      if (!x.q.plan) {
        const sent = await this.deliverAdvice(chat, qid, x.q, advice)
        if (!sent.ok) {
          this.advices.set({ ...rec, state: 'failed', advice })
          return sent
        }
        this.advices.set({ ...rec, state: 'sent', advice })
        const words = adviceWords(advice, x.q)
        this.adviceCard(chat, `The advisor answered ${auto ? "for you, as you didn't" : 'as you asked'}: “${words}”. ${advice.why} (${advice.by})`)
        // asked by the human, they are looking at it: an alert only for one that went by itself
        if (!auto) return { ok: true }
        const t = x.need.task
        this.alert({
          id: randomUUID(),
          from: 'Shepherdr',
          title: `The advisor answered ${t ?? this.chatName(chat)}`,
          body: `${x.q.kind === 'choice' ? x.q.title : 'Its question'}: ${words}`.slice(0, 200),
          go: { place: chat },
          tag: `advice:${chat}`,
          ...(t ? { task: true as const } : {}),
        })
        return { ok: true }
      }
      // a plan: a card the human sends or not
      const card = `advice:${randomUUID().slice(0, 8)}`
      const words = adviceWords(advice, x.q)
      this.chats.post(chat, {
        id: card,
        question: {
          id: card,
          title: `The advisor suggests: “${words.slice(0, 300)}”`,
          kind: 'Question',
          choices: [{ label: 'Send it', description: `${advice.why} (${advice.by})` }, { label: "I'll answer myself" }],
          to: this.chatName(chat),
          noNote: true,
        },
      })
      this.advices.set({ ...rec, state: 'suggested', advice, card })
      this.emit('chat', chat)
      return { ok: true }
    } finally {
      this.advising = false
      this.emit('chat', chat)
      this.emit('snapshot')
      // a run that ended frees its slot: a question that waits for one goes on now
      void this.retryAdvice().catch(() => undefined)
    }
  }

  /**
   * shepherdr advise: a space's coordinator consults the advisor itself, for a question in words or a choice between
   * options, with the human's note where they gave one. It returns at once and the run goes on behind it (an advisor may
   * take eight minutes, longer than a CLI's tool call lives); `done` ends with that run, for the tests. It is advise's own
   * run: the space's advisor and its backups, the caps and leases, one run at a time, and behind one that goes on it queues
   * (a waiting record, which retryAdvice runs when that run ends) rather than refusing. It answers nothing and closes
   * nothing: it ends in a card of the advice in the coordinator's chat, for the human, and the same words to the
   * coordinator as hidden news (consultEnds). Throws what the coordinator is to be told it cannot do.
   */
  consult(chat: string, q: AdviceQuestion, note?: string): { text: string; done?: Promise<void> } {
    const space = this.spaceKey(chat)
    const cwd = this.places.coordinator(chat)?.cwd
    if (!space || !cwd) throw new Error("Only a space's coordinator consults the advisor.")
    const name = this.places.nameOf(chat) ?? chat
    if (!this.settings.advisor(space)) throw new Error(`No advisor is set for ${name}: the human sets one in Settings → Agents → Advisor (advisor.agent), for this space, this machine or Everywhere.`)
    if (!this.adviceChain(space).length) throw new Error(`The advisor of ${name} can't run on this machine: none of its CLIs is installed (Settings → Agents → Advisor).`)
    // a coordinator that asks again and again would spend the advisor's runs: a few at a time, each one's answer frees its place
    const open = this.advices.consults(chat).filter((r) => r.state === 'waiting' || this.consulting.has(r.question)).length
    if (open >= MAX_CONSULTS) throw new Error(`${open} of your questions to the advisor are still open: wait for their answers (they come as news) before you ask more.`)
    const rec: ConsultRec = { chat, question: `${CONSULT}${randomUUID().slice(0, 8)}`, at: Date.now(), state: 'asking', consult: { question: q, ...(note ? { note } : {}) } }
    if (!this.advising) return { text: CONSULT_ASKED, done: this.runConsult(rec, space, cwd).catch(() => undefined) }
    // behind a run that goes on: it waits for its turn, and retryAdvice runs it when that run ends
    this.advices.set({ ...rec, state: 'waiting' })
    this.adviceWait(chat, rec.question, CONSULT_QUEUED)
    return { text: `${CONSULT_ASKED} It is answering another question first; yours is next.` }
  }

  /** one consult's run, from its first ask or from a wait (`before` carries what it was asked): the advisor's chain, then its
   *  end (consultEnds), or a wait again where no harness has room */
  private async runConsult(before: ConsultRec, space: string, cwd: string): Promise<void> {
    const { chat, question: qid } = before
    const q = before.consult.question
    // a consult that waited keeps the harnesses that gave no answer: they are not run again for it
    const tried = before.state === 'waiting' ? [...(before.tried ?? [])] : []
    const rec: ConsultRec = { chat, question: qid, at: Date.now(), state: 'asking', consult: before.consult, ...(tried.length ? { tried } : {}) }
    this.advising = true
    this.consulting.add(qid)
    this.advices.set(rec)
    try {
      const asker = `the coordinator of ${this.places.nameOf(chat) ?? chat}`
      const prompt = advisorPrompt({ question: q, asker, chat: recentChat(this.chats.chat(chat).messages, asker), folder: cwd, human: this.user, note: before.consult.note, consult: true })
      const ran = await this.runChain({ chat, qid, space, cwd, prompt, q, rec, tried, waited: before.state === 'waiting' })
      if (!ran.advice && ran.wait) {
        this.holdAdvice(rec, tried, ran.wait)
        return
      }
      const asked = `You asked the advisor “${clip(q.title, 200)}”.`
      if (!ran.advice) {
        const why = ran.said || 'it gave no answer that fits the question'
        this.consultEnds(rec, 'failed', `The advisor could not answer: ${why}`, `${asked} It could not answer: ${why.replace(/\.$/, '')}.${CONSULT_TAIL.failed}`)
        return
      }
      const { advice } = ran
      if (advice.human) {
        this.consultEnds(
          rec,
          'human',
          `The advisor leaves this to you: ${advice.human} (${advice.by}).`,
          `${asked} It leaves this to the human: ${advice.human} (${advice.by}). It gives no recommendation.${CONSULT_TAIL.human}`,
          advice,
        )
        return
      }
      const words = adviceWords(advice, q)
      const why = advice.why ? ` ${advice.why}` : ''
      this.consultEnds(rec, 'sent', `The advisor recommends: “${words}”.${why} (${advice.by})`, `${asked} It recommends “${words}”.${why} (${advice.by}).${CONSULT_TAIL.advised}`, advice)
    } finally {
      this.advising = false
      this.consulting.delete(qid)
      this.emit('snapshot')
      // the run ended: one that waited for its turn, or for a slot, goes on now
      void this.retryAdvice().catch(() => undefined)
    }
  }

  /** a consult ends: its record, a card of it in the coordinator's chat (what the human sees) and the same words to the
   *  coordinator as Shepherdr's hidden news, so it has a turn and may relay or act. Never an answer to a card, and the
   *  news always says the advice is a recommendation. It is the coordinator's own ask: no Autopilot rule holds it back */
  private consultEnds(rec: ConsultRec, state: 'sent' | 'human' | 'failed', card: string, news: string, advice?: Advice) {
    this.advices.set({ ...rec, state, ...(advice ? { advice } : {}) })
    this.adviceCard(rec.chat, card, `advice-${rec.question}`)
    this.agents.send(rec.chat, hidden(news, 'news', { event: 'advice' }), { ensure: this.starter(rec.chat) }).catch(() => undefined)
  }

  /** a consult that waits (for a harness with room, or for the run before it) is asked now where one of its chain has room:
   *  its run, started at once so that nothing begins another meanwhile. One no answer can come for any more is over */
  private retryConsult(r: ConsultRec): Promise<void> | undefined {
    const space = this.spaceKey(r.chat)
    const cwd = this.places.coordinator(r.chat)?.cwd
    // its space is gone: nobody is left to tell
    if (!space || !cwd) {
      this.advices.set({ ...r, state: 'failed' })
      return undefined
    }
    const left = this.adviceChain(space).filter((c) => !(r.tried ?? []).includes(c.n))
    // the advisor turned off meanwhile, or every harness left was tried: no answer will come
    if (!this.settings.advisor(space) || !left.length) {
      const why = this.settings.advisor(space) ? 'no model of its chain is left to ask' : 'it is no longer set for this space'
      this.consultEnds(r, 'failed', `The advisor could not answer: ${why}.`, `You asked the advisor “${clip(r.consult.question.title, 200)}”. It could not answer: ${why}.${CONSULT_TAIL.failed}`)
      return undefined
    }
    return 'harness' in this.engine.decide(space, this.engine.chainOptions(left)) ? this.runConsult(r, space, cwd).catch(() => undefined) : undefined
  }

  /**
   * One question through the advisor's chain, for advise and consult alike: its primary, then each of its backups in turn.
   * The first that has room under the caps and is not out (choose.ts) runs the question, held for the run as a lease; one
   * that gives no answer falls to the next that has room (`tried`, the caller's own list, grows with it and is kept on the
   * record); when every one left is full or out, `wait` says so and nothing is run. `waited`: the question waited before,
   * so its card says it is asked now, once, when a run starts.
   */
  private async runChain(o: { chat: string; qid: string; space: string; cwd: string; prompt: string; q: AdviceQuestion; rec: AdviceRec; tried: number[]; waited: boolean }) {
    let advice: Advice | undefined
    let said = ''
    let wait: Blocked<{ n: number; h: Harness }>[] | undefined
    let announced = false
    for (let left = this.adviceChain(o.space).filter((c) => !o.tried.includes(c.n)); left.length; ) {
      const c = this.engine.decide(o.space, this.engine.chainOptions(left))
      if ('wait' in c) {
        wait = c.wait
        break
      }
      const { n, h } = c.harness
      // a question that waited gets its card told it is asked now, before the run
      if (o.waited && !announced) this.adviceWait(o.chat, o.qid, `The advisor is asking ${advisorWords(h)} now.`)
      announced = true
      const lease = `advisor:${o.chat}|${o.qid}`
      this.engine.lease(lease, 'advisor', keyOf(h.kind, h.model), o.space)
      let r: { ok: boolean; out: string }
      try {
        r = await this.runAdvisor(h, o.prompt, o.cwd)
      } catch (e) {
        r = { ok: false, out: (e as Error).message }
      } finally {
        this.engine.unlease(lease)
      }
      const parsed = r.ok ? parseAdvice(r.out, o.q) : undefined
      if (parsed) {
        advice = { ...parsed, by: advisorWords(h) }
        break
      }
      o.tried.push(n)
      this.advices.set({ ...o.rec, tried: o.tried })
      said = r.out.replace(/\s+/g, ' ').trim().slice(-200)
      // what it said whole, for the day it needs explaining: the log keeps only its end
      const kept = this.keepAdvisorOutput(o.chat, r.out)
      console.error(`shepherdr: the advisor (${advisorWords(h)}) gave no answer for ${o.chat}: ${said || 'nothing it said made sense'}${kept ? ` (whole: ${kept})` : ''}`)
      left = left.filter((l) => l.n !== n)
    }
    return { advice, said, wait }
  }

  /** none of the harnesses left has room now: the question waits (retryAdvice), and its card says which are full or out */
  private holdAdvice(rec: AdviceRec, tried: number[], wait: Blocked<{ n: number; h: Harness }>[]) {
    this.advices.set({ ...rec, state: 'waiting', tried })
    // every harness of its chain blocked (0 allowed): the question is not asked, and its card says the limits block it
    if (allBlocked(wait)) {
      const b = blockedWords(wait)
      this.adviceWait(
        rec.chat,
        rec.question,
        `${b.is === 'blocked (0 allowed)' ? 'The advisor is blocked by the limits' : 'The advisor cannot run'}: every model it may use is ${b.is}: ${b.fix}${b.at}.`,
      )
    } else this.adviceWait(rec.chat, rec.question, `The advisor waits: ${waitWords(wait, { words: (x) => chainWords(x.h), shown: (s) => this.places.shownName(s) })}`)
  }

  /** the advisor's chain as it may run now: its primary (0), then its backups in order (n), each one that is set and whose
   *  CLI runs headless here (canAdvise) and is installed */
  private adviceChain(space: string): { n: number; h: Harness }[] {
    const out: { n: number; h: Harness }[] = []
    for (let n = 0; n <= MAX_BACKUPS; n++) {
      const h = this.settings.advisor(space, n)
      if (h && canAdvise(h.kind) && this.engine.installed(h.kind)) out.push({ n, h })
    }
    return out
  }

  /**
   * The questions that wait for a harness with room (advise: `waiting`) are asked again as soon as one of their chain has
   * room: looked at with every health look (the caps are read there) and after each advisor run ends. One run at a time
   * (advise). A question no longer open was answered meanwhile: it is never answered now, its record is closed as the
   * human's. Nothing is started while every harness left is still full or out.
   */
  async retryAdvice(): Promise<void> {
    if (this.advising) return
    for (const r of this.advices.waiting()) {
      if (r.consult) {
        const run = this.retryConsult({ ...r, consult: r.consult })
        if (!run) continue
        await run
        return
      }
      const x = this.advisable(r.chat).find((y) => y.qid === r.question)
      if (!x) {
        this.advices.set({ ...r, state: 'human' })
        this.emit('chat', r.chat)
        continue
      }
      const left = this.adviceChain(x.space).filter((c) => !(r.tried ?? []).includes(c.n))
      if (!left.length) {
        this.advices.set({ ...r, state: 'failed' })
        continue
      }
      if ('harness' in this.engine.decide(x.space, this.engine.chainOptions(left))) {
        await this.advise(r.chat, r.question, r.auto ?? false).catch(() => undefined)
        return
      }
    }
  }

  /** the card that says an advisor question waits (or is asked now): one per question, updated in place, in its chat and,
   *  for a task's question, in its space's chat too (adviceCard) */
  private adviceWait(chat: string, qid: string, text: string) {
    this.adviceCard(chat, text, `advice-wait:${qid}`)
  }

  /** the advisor's answer goes to the agent as the human's would: the card's pick, the CLI's keys, or its words */
  private async deliverAdvice(chat: string, qid: string, q: AdviceQuestion, a: Advice): Promise<{ ok: boolean; error?: string }> {
    if (q.kind === 'words') {
      await this.send(chat, `The advisor, answering for ${this.user} (who left your question to it): ${a.reply}`, [], true)
      return { ok: true }
    }
    const r = (await this.answer({ type: 'answer', chat, question: qid, choice: a.choice ?? 0, choices: a.choices, other: a.other }, 'The advisor')) as { ok?: boolean; error?: string }
    return r.ok ? { ok: true } : { ok: false, error: r.error ?? 'The question no longer takes that answer.' }
  }

  /** an advisor run's words that gave no answer, kept whole in ~/.shepherdr/advisor (the twenty newest): its file */
  private keepAdvisorOutput(chat: string, out: string): string | undefined {
    try {
      const dir = join(HOME, 'advisor')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${chat.replace(/[^\w-]+/g, '_')}.txt`)
      writeFileSync(file, out)
      const old = readdirSync(dir).sort().slice(0, -20)
      for (const f of old) rmSync(join(dir, f), { force: true })
      return file
    } catch {
      return undefined
    }
  }

  /** a short note from the advisor in the chat its question is in, and in the space's chat for a task's (where its
   *  needs-you card shows the question too): beside the question, which still waits wherever it shows */
  private adviceCard(chat: string, text: string, card?: string) {
    const at = Date.now()
    const t = chat.includes('/') ? this.engine.task(chat.split('/')[0]) : undefined
    for (const key of [chat, ...(t ? [t.project] : [])]) {
      const id = `${card ?? `advice-note:${at}`}:${key === chat ? 'chat' : 'space'}`
      // in the space's chat its task's id leads it, as a link to the task
      this.chats.post(key, { id, card: { id, aside: true, text, ...(t && key !== chat ? { task: t.id } : {}) } })
      this.emit('chat', key)
    }
  }

  /** the advisor's suggestion card answered: sent to the agent as the human's own answer, or left there */
  private async adviceAnswered(card: string, choice: number, dismiss = false): Promise<{ ok: boolean; error?: string }> {
    const r = this.advices.byCard(card)
    if (!r?.advice) return { ok: false, error: 'That advice is gone.' }
    if (r.state !== 'suggested') return { ok: false, error: 'This advice was answered already.' }
    this.chats.answer(r.chat, card, dismiss ? 1 : choice)
    if (dismiss || choice !== 0) {
      this.advices.set({ ...r, state: 'human' })
      this.emit('chat', r.chat)
      return { ok: true }
    }
    const x = this.needs(r.chat).find((n) => n.question?.id === r.question || (!n.question && r.question.startsWith('words:')))
    if (!x) {
      this.advices.set({ ...r, state: 'human' })
      return { ok: false, error: 'The question no longer waits: it was answered meanwhile.' }
    }
    const q: AdviceQuestion = x.question ? { kind: 'choice', title: x.question.title, choices: x.question.choices, multi: x.question.multi, other: x.question.other } : { kind: 'words', title: '' }
    // sent on the human's word: their answer, the advisor's words
    const sent =
      q.kind === 'words'
        ? (await this.send(r.chat, r.advice.reply ?? '', [], true), { ok: true })
        : ((await this.answer({ type: 'answer', chat: r.chat, question: r.question, choice: r.advice.choice ?? 0, choices: r.advice.choices, other: r.advice.other })) as {
            ok?: boolean
            error?: string
          })
    this.advices.set({ ...r, state: sent.ok ? 'sent' : 'failed' })
    this.emit('chat', r.chat)
    return sent.ok ? { ok: true } : { ok: false, error: (sent as { error?: string }).error ?? 'The question no longer takes that answer.' }
  }

  /** a needs-you card in a space's chat carries what its task asks, to answer there as in the task's own chat: its
   *  question cards as they stand there, or the agent's plain question and a reply box. What it asked is kept on the
   *  card once seen, so it still shows how it was answered */
  private withAsks(c: Chat): Chat {
    const shown = this.syncAsks(c.key)
    if (!shown.size) return c
    return { ...c, messages: c.messages.map((m) => (m.card && shown.has(m.card.id) ? { ...m, card: { ...m.card, ask: shown.get(m.card.id) } } : m)) }
  }

  private syncAsks(coordKey: string): Map<string, CardAsk> {
    const l = this.chats.log(coordKey)
    const latest = new Map<string, string>()
    for (const p of l.posted) if (p.card?.task) latest.set(p.card.task, p.card.id)
    const chats = new Map<string, Chat>()
    const chatOf = (key: string) => chats.get(key) ?? chats.set(key, this.chats.chat(key)).get(key)!
    const shown = new Map<string, CardAsk>()
    let saved = false
    for (const p of l.posted) {
      const card = p.card
      if (!card?.task) continue
      const t = this.engine.task(card.task)
      const last = latest.get(card.task) === card.id && card.status === 'need'
      if (!t || (!card.ask && !last)) continue
      const key = `${t.id}/Agent`
      const waits = last && this.engine.statusOf(t) === 'need'
      // settled cards never change again: skip rebuilding their task chats
      if (!waits && card.ask && (card.ask.reply ? !!card.ask.answered : !!card.ask.questions?.length && card.ask.questions.every((q) => q.sent !== undefined && q.elsewhere))) {
        shown.set(card.id, { ...card.ask, open: false })
        continue
      }
      const tc = chatOf(key)
      const open = waits ? openCards(tc) : []
      // what it asks now, once seen: a question card that came while it waits, or its plain question
      if (open.length && open.some((m) => !card.ask?.questions?.some((q) => q.id === m.question.id)) && (!card.ask || !this.askOf(card.ask, tc, false).open)) {
        card.ask = { chat: key, questions: open.map((m) => m.question) }
        saved = true
      } else if (waits && !card.ask && !open.length && this.agents.status(key) !== 'blocked' && !/^needs you: (?:Went wrong|Signed out)/.test(card.text)) {
        const r = lastReply(tc)
        if (r?.text) {
          card.ask = { chat: key, reply: { id: r.id, text: r.text } }
          saved = true
        }
      }
      if (card.ask) {
        const resolved = this.askOf(card.ask, tc, waits, t.id)
        shown.set(card.id, resolved)
        if (!waits && !resolved.open && !this.chats.isReading(key) && (t.archived || ended(t) || !last)) {
          card.ask = resolved
          saved = true
        }
      }
    }
    if (saved) this.chats.saveLog(coordKey)
    return shown
  }

  /** a needs-you card's ask as it stands now in its task's chat: each question as it is there (a terminal's menu is
   *  gone once answered), whether it still takes an answer, and where it was answered */
  private askOf(ask: CardAsk, tc: Chat, waits: boolean, task = ask.chat.split('/')[0]): CardAsk {
    const link = (label: string) => ({ label, chat: ask.chat, name: `${task} chat` })
    // what the advisor can take of it, as on the task's own cards: Ask the advisor shows here too
    const advisable = waits ? new Set(this.advisable(ask.chat).map((x) => x.qid)) : new Set<string>()
    if (ask.reply) {
      const at = tc.messages.findIndex((m) => m.id === ask.reply!.id)
      const yours = at >= 0 ? tc.messages.slice(at + 1).find((m) => m.who === 'you' && !m.waiting && (m.text || m.file)) : undefined
      const answered = ask.answered ?? (yours ? { where: 'task' as const, text: yours.text ?? yours.file?.name } : !waits ? { where: 'task' as const } : undefined)
      return { ...ask, answered, open: !answered && waits, ...(!answered && advisable.has(`words:${ask.reply.id}`) ? { advise: true } : {}) }
    }
    const live = new Map(tc.messages.flatMap((m) => (m.question ? [[m.question.id, m.question] as const] : [])))
    const open = new Set(openCards(tc).map((m) => m.question.id))
    const qs = (ask.questions ?? []).map((q) => live.get(q.id) ?? { ...q, sent: -1, said: ask.answered?.text, dismissed: ask.answered?.dismissed })
    const settled = qs.every((q) => q.sent !== undefined)
    const dismissed = !!ask.answered?.dismissed || qs.some((q) => q.dismissed)
    const where = ask.answered?.where ?? (qs.some((q) => q.via === 'terminal') ? 'terminal' : 'task')
    const answeredLabel = where === 'space' ? 'Answered here ·' : where === 'terminal' ? 'Answered in the terminal ·' : 'Answered in'
    const questions = qs.map((q): Question => {
      if (q.sent === undefined && (!waits || !open.has(q.id))) return { ...q, sent: -1, elsewhere: link('No longer waits ·') }
      // the words it was answered with show on the card; the message that said them is in the task's chat
      // each question says how it was settled: a dismissed one among answered ones says so for itself
      return q.sent === undefined ? { ...q, ...(advisable.has(q.id) ? { advise: true } : {}) } : { ...q, via: undefined, elsewhere: link(q.dismissed ? 'Dismissed ·' : answeredLabel) }
    })
    return { ...ask, questions, answered: settled ? { where, text: ask.answered?.text, dismissed: dismissed || undefined } : undefined, open: !settled && questions.some((q) => q.sent === undefined) }
  }

  /** answered on a needs-you card in its space's chat: the card says so, and the space's coordinator hears the human
   *  answered it, so it doesn't answer it too; dismissed: closed without an answer, and the coordinator hears that */
  private answeredHere(space: string, key: string, title: string, text: string, dismissed = false) {
    const l = this.chats.log(space)
    const p = l.posted.findLast((x) => x.card?.ask?.chat === key)
    if (p?.card?.ask) {
      p.card.ask.answered = { where: 'space', text, dismissed: dismissed || undefined }
      this.chats.saveLog(space)
    }
    const task = key.split('/')[0]
    const words = dismissed
      ? `The human dismissed ${task}'s card “${excerpt(title, 120)}” in this chat without answering it: ${task}'s agent heard the decline and acts on it. Nothing else to say: reply with only <no-reply>dismissed by the human</no-reply>.`
      : `The human answered ${task}'s question from its card in this chat (“${excerpt(title, 120)}”: ${excerpt(text, 200)}). It went to ${task}'s agent as their answer: don't answer it too. Nothing else to say: reply with only <no-reply>answered by the human</no-reply>.`
    this.agents.send(space, hidden(words, 'news', { task, event: dismissed ? 'dismissed' : 'answered' })).catch(() => undefined)
    this.emit('chat', space)
  }

  private replies = new Set<string>()

  /** a reply to a plain question from its needs-you card: once, though two screens show it, and the card says
   *  answered only once it went to the agent */
  private async replyHere(space: string, a: Extract<Action, { type: 'send' }>) {
    if (!a.reply || this.replies.has(a.chat) || !this.askOpen(space, a.chat, a.reply)) return { ok: false, error: 'This card is answered already.' }
    this.replies.add(a.chat)
    try {
      const r = await this.send(a.chat, this.replying(a.chat, a.text, a.reply), a.attachments ?? [], false, a.cid)
      this.chats.repliedFrom(a.chat, a.reply, space)
      this.answeredHere(space, a.chat, this.chats.chat(a.chat).messages.find((m) => m.id === a.reply)?.text ?? 'its question', a.text)
      return r
    } finally {
      this.replies.delete(a.chat)
    }
  }

  /** does the needs-you card for this task's chat still take an answer */
  private askOpen(space: string, key: string, reply?: string) {
    const card = this.chats.log(space).posted.findLast((p) => p.card?.task && `${p.card.task}/Agent` === key)?.card
    const t = this.engine.task(key.slice(0, -'/Agent'.length))
    return !!card?.ask && !!t && (!reply || card.ask.reply?.id === reply) && this.askOf(card.ask, this.chats.chat(key), card.status === 'need' && this.engine.statusOf(t) === 'need').open
  }

  /** the space a needs-you card's answer came from, when that is the task's own space */
  private spaceOf(key: string, space?: string) {
    return space && key.endsWith('/Agent') && this.engine.task(key.slice(0, -'/Agent'.length))?.project === space ? space : undefined
  }

  /* ---------- artifacts ---------- */

  private artifactView(a: ArtifactRec): Artifact {
    const last = this.artifacts.latest(a)
    return {
      id: a.id,
      title: a.title,
      place: a.place,
      at: last.at,
      v: last.n,
      when: age(last.at),
      by: last.by,
      keeper: this.chatName(this.keeperOf(a)),
      thumb: a.thumb,
      chats: [...new Set(a.versions.flatMap((v) => (v.chat ? [v.chat] : [])))],
      versions: [...a.versions]
        .reverse()
        .map((v) => ({ n: v.n, when: age(v.at), by: v.by, note: v.note, html: v.html, what: v.html === v.n ? undefined : v.data === v.n ? ('data' as const) : ('title' as const) })),
    }
  }

  /** who hears from an artifact: the agent that made its latest version, while it has a task to come back to; its
   *  place's coordinator after that (or when it came from a terminal) */
  private keeperOf(a: ArtifactRec) {
    const chat = this.artifacts.latest(a).chat
    if (!chat) return a.place
    if (!chat.includes('/')) return chat
    const t = this.engine.task(chat.split('/')[0])
    return t && !ended(t) ? chat : a.place
  }

  /** the machine an artifact lives on, when it is not this one */
  private artifactPeer(id: string) {
    if (this.artifacts.get(id)) return undefined
    return this.peers?.list().find((l) => l.snap?.artifacts?.some((x) => x.id === id))
  }

  async artifact(id: string, v?: number): Promise<{ html: string; data?: unknown; sent?: string } | undefined> {
    const peer = this.artifactPeer(id)
    if (peer) {
      const r = await this.peers!.fetch(peer, `/api/artifacts/${encodeURIComponent(id)}/raw${v ? `?v=${v}` : ''}`).catch(() => null)
      return r?.ok ? ((await r.json()) as { html: string; data?: unknown; sent?: string }) : undefined
    }
    const a = this.artifacts.get(id)
    const html = a && this.artifacts.html(a, v)
    return html ? { html, data: this.artifacts.data(a, v), sent: this.artifacts.sentFor(a, v) } : undefined
  }

  async artifactThumb(id: string, dark: boolean): Promise<Blob | null> {
    const peer = this.artifactPeer(id)
    if (peer) {
      const r = await this.peers!.fetch(peer, `/api/artifacts/${encodeURIComponent(id)}/thumb${dark ? '?dark=1' : ''}`).catch(() => null)
      return r?.ok ? r.blob() : null
    }
    const a = this.artifacts.get(id)
    const f = a?.thumb ? Bun.file(this.artifacts.thumbFile(a.id, dark)) : null
    return f && (await f.exists()) ? f : null
  }

  watch(chats: string[], terms: string[]) {
    this.peers?.watch(chats, terms[0] ?? null)
    if (this.peers) {
      chats = chats.filter((k) => !this.peers!.owner(k))
      terms = terms.filter((k) => !this.peers!.owner(k))
    }
    this.watched = chats
    this.terms = terms
    this.agents.watchTerminals(terms)
    for (const k of terms) this.agents.screen(k).then((s) => this.emit('terminal', k, s))
    for (const k of chats) this.agents.discoverLog(k)
  }

  private async pollChats() {
    // a cut its log only named after its turn ended is looked for again
    this.lookForLateCut()
    for (const k of new Set([...this.watched, ...Object.keys(this.agents.records).filter((k) => !['gone', 'working'].includes(this.agents.status(k)))])) {
      // pull first: the reply's read goes by the turn the log shows now
      const pulled = this.chats.pull(k)
      const menu = await this.chats.readMenu(k).catch(() => false)
      const reply = await this.chats.readReply(k).catch(() => false)
      // what runs in the background shows live too, though its agent writes nothing meanwhile
      const jobs = this.chats.jobsChanged(k)
      if (pulled || menu || reply || jobs) this.emit('chat', k)
    }
    // replies a voice call reads out
    for (const [k, fns] of this.replyFns) {
      if (!fns.size) continue
      this.chats.pull(k)
      const last = this.chats.lastReply(k)
      if (last && last !== this.lastAgentMsg.get(k)) {
        if (this.lastAgentMsg.has(k)) fns.forEach((f) => f(excerpt(last, 600)))
        this.lastAgentMsg.set(k, last)
      }
    }
  }

  async upload(chat: string, name: string, data: Uint8Array, signal?: AbortSignal) {
    // a file lands on the machine of the agent it is for
    const peer = this.peers?.owner(chat)
    if (peer) {
      const body = new FormData()
      body.append('chat', chat)
      body.append('file', new File([new Uint8Array(data)], name))
      const r = await this.peers!.fetch(peer, '/api/upload', { method: 'POST', body, signal })
      return ((await r.json()) as { path: string }).path
    }
    // on the machine of the agent it is for: there it reads it
    const dir = join(boxDir(), 'inbox', chatDir(chat))
    task.mkdirSync(dir, { recursive: true })
    const safe = name.replace(/[^a-zA-Z0-9_. -]+/g, '_').slice(0, 120) || 'file'
    // its own path even next to a file of the same name: a reaction names the file by it
    const f = join(dir, `${Date.now().toString(36)}${randomUUID().slice(0, 4)}-${safe}`)
    task.writeFileSync(f, data)
    return f
  }

  /** Talk to type: whisper.cpp on this machine writes the recording down, with the model and language Settings name.
   *  The words come back; the audio and its wav go with the temporary folder, so nothing is kept. */
  dictate(audio: Blob, signal?: AbortSignal) {
    return dictation(audio, this.settings.get('dictate.model'), this.settings.get('dictate.language'), { signal })
  }

  async attachment(chat: string, path: string) {
    // only a file attached in this chat, or uploaded for it and still waiting in the message box, and only from the
    // inbox: a path that leads anywhere else is refused
    if (!this.chat(chat)) return null
    const peer = this.peers?.owner(chat)
    if (peer) {
      const r = await this.peers!.fetch(peer, `/api/file?chat=${encodeURIComponent(chat)}&path=${encodeURIComponent(path)}`).catch(() => null)
      return r?.ok ? r.blob() : null
    }
    const real = this.inboxFile(chat, path)
    if (!real) return null
    return BOX ? new Blob([new Uint8Array(task.readFileSync(real))], { type: fileType(real).type }) : Bun.file(real)
  }

  /** a file of this chat's own inbox, as it really is on disk, or null: what a chat line names, and nothing else */
  private inboxFile(chat: string, path: string): string | null {
    const c = this.chat(chat)
    if (!c) return null
    const sent = c.messages.some((m) => m.file?.path === path)
    try {
      const inbox = task.realpathSync(join(boxDir(), 'inbox'))
      const real = task.realpathSync(path.replace(/^~(?=\/)/, boxHome()))
      // a file sent before this machine was run from the main one is still in its own install's inbox
      const old = () => {
        try {
          return BOX ? real.startsWith(task.realpathSync(join(boxHome(), '.shepherdr', 'inbox')) + sep) : false
        } catch {
          return false
        }
      }
      const ok = sent ? real.startsWith(inbox + sep) || old() : dirname(real) === join(inbox, chatDir(chat))
      if (!ok || !task.statSync(real).isFile()) return null
      return real
    } catch {
      return null
    }
  }

  /** a tile's small copy of a picture (thumb) or a still of a video (poster), made once from this chat's own file and
   *  kept beside it; null when it isn't worth one, and the screen shows the file itself (server/live/media.ts) */
  async media(chat: string, path: string, want: Small): Promise<Blob | null> {
    // a chat on another machine: its tile asks that machine, which holds the file and makes the small copy there (the
    // same route: it serves only a file that chat really has)
    const peer = this.peers?.owner(chat)
    if (peer) {
      const q = new URLSearchParams({ chat, path, [want]: '1' })
      const r = await this.peers!.fetch(peer, `/api/file?${q}`).catch(() => null)
      return r?.ok ? r.blob() : null
    }
    const real = this.inboxFile(chat, path)
    if (!real) return null
    const small = await smaller(real, want).catch(() => null)
    if (!small) return null
    return BOX ? new Blob([new Uint8Array(task.readFileSync(small))], { type: 'image/jpeg' }) : Bun.file(small)
  }

  /* ---------- a chat's activity: a turn's steps, a step's output, a background job ---------- */

  async activity(ask: ActivityAsk): Promise<ActivityAnswer> {
    const peer = this.peers?.owner(ask.chat)
    if (peer) {
      if (!peer.reachable) return { error: `Can't reach ${peer.rec.machine} right now.` }
      return this.onPeer(peer, `/api/activity?${new URLSearchParams({ chat: ask.chat, what: ask.what, id: ask.id })}`)
    }
    if (!this.agents.record(ask.chat)) return { error: 'No such chat.' }
    return this.chats.activity(ask)
  }

  /* ---------- a task's worktree, for its side panel ---------- */

  /** what PR a task has, asked of gh: kept a little while, so a panel open on many screens asks GitHub once */
  private prs = new Map<string, { at: number; v: Promise<unknown> }>()

  async worktree(ask: WorktreeAsk): Promise<unknown> {
    if (!has('worktree')) throw new Error('The worktree plugin is off.')
    const peer = this.peers?.owner(ask.task)
    if (peer) {
      if (!peer.reachable) throw new Error(`Can't reach ${peer.rec.machine} right now.`)
      const q = new URLSearchParams({ task: ask.task, what: ask.what, ...('path' in ask ? { path: ask.path } : {}) })
      return this.onPeer(peer, `/api/worktree?${q}`)
    }
    const t = this.engine.tasks.find((x) => x.id === ask.task && this.places.space(x.project))
    if (!t) throw new Error(`No task ${ask.task}.`)
    if (!t.worktree || !task.existsSync(t.worktree))
      throw new Error(ended(t) ? `${t.id} is Done (${t.closed ? 'nothing to merge' : 'merged'}): its worktree was put away.` : `${t.id} has no worktree yet.`)
    const base = t.base ?? this.places.space(t.project)!.base
    if (ask.what === 'files') return listFiles(t.worktree)
    if (ask.what === 'file') return readFile(t.worktree, ask.path)
    if (ask.what === 'diff') return diffFiles(t.worktree, base)
    if (ask.what === 'patch') return diffPatch(t.worktree, base, ask.path)
    const had = this.prs.get(t.id)
    if (had && Date.now() - had.at < 30_000) return had.v
    const v = pullRequest(t.worktree, t.branch ?? '')
    for (const [k, x] of this.prs) if (Date.now() - x.at > 300_000) this.prs.delete(k)
    this.prs.set(t.id, { at: Date.now(), v })
    return v
  }

  /* ---------- a task's merge log, for its side panel ---------- */

  async gateLog(ask: GateLogAsk): Promise<GateLogView> {
    if (!has('merge-log')) throw new Error('The merge log plugin is off.')
    // a log named outright: read that name and nothing else, and only inside Shepherdr's gates folder
    if ('log' in ask) {
      const name = ask.log
      if (!parseGateLogName(name)) throw new Error(`Not a gate log's name: ${name}`)
      return readGateLog(join(home(), 'gates'), name, {
        from: ask.from,
        live: false,
        kind: name.endsWith('.pre.log') ? 'preflight' : 'gate',
      })
    }
    const peer = this.peers?.owner(ask.task)
    if (peer) {
      if (!peer.reachable) throw new Error(`Can't reach ${peer.rec.machine} right now.`)
      const q = new URLSearchParams({ task: ask.task })
      if (ask.from !== undefined) q.set('from', String(ask.from))
      return this.onPeer(peer, `/api/merge-log?${q}`) as Promise<GateLogView>
    }
    const t = this.engine.tasks.find((x) => x.id === ask.task && this.places.space(x.project))
    if (!t) throw new Error(`No task ${ask.task}.`)
    const dir = join(home(), 'gates')
    const live = this.engine.liveGate(t)
    if (live) return readGateLog(dir, basename(live.log), { from: ask.from, live: true, kind: live.kind, at: live.at })
    const found = findGateLog(dir, t.id)
    if (!found) return { log: null, live: false, total: 0, from: 0, lines: [] }
    return readGateLog(dir, found.name, { from: ask.from, live: false, kind: found.pre ? 'preflight' : 'gate' })
  }

  /* ---------- adding spaces ---------- */

  /** a repo becomes a space: its own herdr space, with its coordinator in it; `found`: this add found an existing
   *  space again, by its repo's id, at the folder the repo is in now */
  private async addAsSpace(path: string, name?: string): Promise<{ space: Space; found: boolean; existing: boolean; moved: boolean }> {
    const added: { found?: boolean; existing?: boolean } = {}
    const pr = await this.places.add(path, name, added)
    const id = placeId.space(pr.name)
    // its repo found again elsewhere here: its coordinator works in the folder it is in now — unless it is mid-turn,
    // which it finishes where it is (the space's own folder is what its commands use from now on)
    const busy = ['working', 'blocked'].includes(this.agents.status(id))
    if (added.found && !busy) this.coordinator(id, { restart: async () => undefined }).catch(() => undefined)
    else this.coordinator(id).catch(() => undefined)
    this.emit('snapshot')
    return { space: pr, found: !!added.found, existing: !!added.existing, moved: !!added.found && busy }
  }

  /**
   * Shepherdr forgets a space, as `shepherdr space remove` and the sidebar's menu do: nothing on disk changes. Its
   * coordinator closes; its tasks, chat and mode are kept and come back if it is added again. Refused while one of its
   * tasks is working: pause or finish it first. A home space is never removed, nor a machine's last space.
   */
  private async removeSpace(name: string) {
    if (this.places.find(name)?.id === placeId.home()) throw new Error(`${name} is ${NAME}'s home space: it can be renamed, not removed.`)
    const pr = this.places.byName(name)
    if (!pr) throw new Error(`No space called ${name}`)
    if (this.places.shown().length < 2) throw new Error(`${name} is the last space on ${NAME}: a machine always keeps one.`)
    const id = placeId.space(pr.name)
    const working = this.engine.tasks.filter((t) => t.project === id && !t.archived && this.engine.statusOf(t) === 'work').map((t) => t.id)
    if (working.length > 1) throw new Error(`${working.slice(0, -1).join(', ')} and ${working.at(-1)} are still working: pause or finish them first.`)
    if (working.length) throw new Error(`${working[0]} is still working: pause or finish it first.`)
    this.places.remove(pr.name)
    await this.agents.finish(id)
    this.emit('snapshot')
    return pr
  }

  /** the other machine a request is for; none for this one */
  private peerFor(machine: string) {
    if (!machine || machine === HOST) return null
    const l = this.peers?.owner(placeId.machine(machine))
    if (!l) throw new Error(`No machine called ${machine}.`)
    if (!l.reachable) throw new Error(`Can't reach ${machine} right now.`)
    return l
  }

  private async onPeer<T>(l: NonNullable<ReturnType<LiveSource['peerFor']>>, path: string, init?: RequestInit): Promise<T> {
    const r = await this.peers!.fetch(l, path, { ...init, signal: AbortSignal.timeout(20_000) })
    const b = (await r.json().catch(() => ({}))) as T & { error?: string }
    if (!r.ok) throw new Error(b.error ?? `${l.rec.machine} said ${r.status}`)
    return b
  }

  async folders(machine: string, path: string): Promise<Folders> {
    const l = this.peerFor(machine)
    if (l) return this.onPeer(l, `/api/folders?machine=${encodeURIComponent(machine)}&path=${encodeURIComponent(path)}`)
    return listFolders(
      path,
      this.places.spaces.map((p) => p.path),
    )
  }

  async addSpace(req: AddSpace): Promise<{ place: string }> {
    const l = this.peerFor(req.machine)
    if (l) return this.onPeer(l, '/api/spaces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req) })
    const name = req.name === undefined ? undefined : req.name.trim()
    // its name is checked where the space is made, and only when it is a new one: a folder that turns out to be a space
    // already (its repo's id, or a link left at the old name) keeps the name it has
    // never git init the home folder itself: it is the home space already
    if (resolveInHome(req.path).abs === resolveInHome('~').abs) throw new Error('Your home folder is the home space already: pick a folder in it.')
    const at = req.create ? await makeRepo(req.path) : resolveInHome(req.path).abs
    const { space } = await this.addAsSpace(at, name)
    return { place: placeId.space(space.name) }
  }

  /** take the main machine's Everywhere defaults (a worker for another machine), and what a change sets going */
  private adoptEverywhere() {
    const all = sharedEverywhere()
    if (!all || !this.settings.adopt(all)) return
    this.engine.release()
    // the restart hint of the chats open now
    for (const k of this.watched) this.emit('chat', k)
    this.emit('snapshot')
  }

  /** what a changed default sets going: Done tasks archived on time, held ones started where there is room */
  private settingChanged(key: string) {
    // what it reads is out of date: the Limits and Queue views are dropped, not kept until their interval is over
    this.dropViews()
    if (key === 'tasks.archiveAfter') this.engine.autoArchive()
    // a limit that changed may free a held task (or hold one): the held ones are looked at again
    if (key.startsWith('machine.') || key.startsWith('quota.') || key === 'models.maxAtOnce' || key === MIN_PRIORITY_KEY || key === 'space.maxTasks' || SCOPE_KEYS.includes(key)) this.engine.release()
    // an agent's CLI, model or effort (a priority's task primary too: task.high.model…): the restart hint of the chats open
    // now, and the way back re-reads what Settings name
    const level = levelKeyOf(key)
    if (/^(task|coordinator)\.(agent|model|effort)$/.test(key) || (level?.role === 'task' && level.n === 0)) {
      this.reconcileReturns()
      this.refreshGoingBack()
      this.engine.release()
      for (const k of this.watched) this.emit('chat', k)
    }
    // the watch's own switch: what goes back, and what starts, follows it at once
    if (key === 'backup.watchReturn') {
      this.refreshGoingBack()
      this.engine.release()
    }
    this.emit('snapshot')
  }

  /** this machine's levels for the Models table and the profiles: the home space (~) and each space, by the name the
   *  sidebar gives it */
  private matrixSpaces(): { key: string; name: string }[] {
    const shown = new Map(this.placeList().map((p) => [p.id, p.name]))
    return ['~', ...this.places.spaces.map((p) => p.name)].map((key) => ({ key, name: shown.get(key === '~' ? placeId.home() : placeId.space(key)) ?? key }))
  }

  /** what a profile reads and writes: this machine's settings and its spaces */
  private profileSite(): Site {
    return { settings: this.settings, machine: { host: HOST, name: NAME }, spaces: this.matrixSpaces() }
  }

  /** a profile wrote these settings: each key's follow-up, as the setting action gives it */
  private profilesWritten(changes: Change[]) {
    for (const key of new Set(changes.map((c) => c.key))) this.settingChanged(key)
    this.emit('snapshot')
  }

  /** the model policy applied or undid a proposal: each key's follow-up, as a profile's write gets it */
  private policyWritten(keys: string[]) {
    for (const key of new Set(keys)) this.settingChanged(key)
    this.emit('snapshot')
  }

  /** what a profile's change does to the waiting tasks it reaches: they take what Settings name now (the apply-waiting
   *  question, without asking); in words, one line per kind and place */
  private profileRetune(changes: Change[]): string[] {
    const picks = waitingPicks(changes)
    return [...new Set(picks.map(({ kind, change }) => waitingLine(kind, this.applyWaiting(change.key, change.at))))]
  }

  /** a scheduled profile's line for the human: a card in the home space's chat, and an alert too when it was not applied,
   *  so a refused apply is seen once and not only in the chat */
  private profileReport(text: string, failed: boolean, name: string) {
    const home = placeId.home()
    const id = `profile-schedule:${randomUUID().slice(0, 8)}`
    this.chats.post(home, { id, card: { id, text } })
    if (this.watched.includes(home)) this.emit('chat', home)
    if (failed)
      this.alert({
        id: randomUUID(),
        from: 'Shepherdr',
        title: clip(`${name} was not applied`, TITLE_MAX),
        body: clip(text, BODY_MAX),
        go: { place: home, focus: id },
        tag: `profile-schedule:${name}`,
      })
    this.emit('snapshot')
  }

  /** a task agent's or a reviewer's Setting changed at a level (Everywhere, this machine, or a space): the waiting tasks
   *  it reaches take what Settings name for their space now (engine.retuneWaiting, engine.retuneReviewers); dry: the
   *  counts only */
  private applyWaiting(key: string, level: Level, dry = false): Retune {
    const scope = typeof level === 'object' ? { space: level.space } : { key }
    const kind = waitingKind(key)
    // a priority's own keys (task.high.model…) reach only the waiting tasks of that priority
    const raised = levelKeyOf(key)?.level
    const r = kind === 'reviewer' ? this.engine.retuneReviewers(scope, dry, raised) : kind === 'backup' ? this.engine.retuneBackups(scope, dry, raised) : this.engine.retuneWaiting(scope, dry, raised)
    if (!dry && r.changed) this.emit('snapshot')
    return r
  }

  /* ---------- coordinators ---------- */

  /**
   * Start (or resume) a place's coordinator: on Settings' CLI, model and effort the first time, then on what it runs on
   * (its chat's pickers change those) until it is restarted on others (`as`; `restart` stops its turn and says what
   * it is told first).
   */
  private coordinator(id: string, o: { as?: Harness; restart?: () => Promise<string | undefined> } = {}) {
    const c = this.places.coordinator(id)
    if (!c) throw new Error(`No space ${id}`)
    const set = this.settings.harness('coordinator', this.spaceKey(id))
    const rec = this.agents.record(id)
    // a first start (nothing kept, nothing chosen by hand) takes the first harness of its chain with room under the caps
    const start = !o.as && !rec ? this.coordinatorStart(id, set) : undefined
    // a blocked model (0 allowed) starts nothing, not even by hand: a coordinator whose every model is blocked does not start
    if (start && 'blocked' in start) return this.refuseBlocked(id, start.blocked, (x) => chainWords((x as { h: Harness }).h))
    // every model of its chain full or out: it waits for room, and starts once one has it (coordinatorsWaiting)
    if (start && 'full' in start) return this.refuseFull(id, start.full, (x) => chainWords((x as { h: Harness }).h), true)
    if (start) this.startedByCaps(id, start)
    const h = o.as ?? (start ? start.h : rec ? undefined : set)
    // a start by hand, a takeover, or a relaunch of one that is not running, on a model that is blocked or full is refused
    // too (an agent that runs keeps running: ensure returns it as it is, and adds no run)
    const space = this.spaceKey(id) ?? ''
    const key = h ? keyOf(h.kind, h.model) : rec ? keyOf(rec.kind, rec.model) : undefined
    const startsNew = !!o.as || (!start && this.agents.status(id) === 'gone')
    const hold = key !== undefined && startsNew ? this.engine.capHold(space, key, id) : undefined
    const named = () => (h ? harnessWords(fitHarness(h)) : key!)
    if (hold && allBlocked(hold)) return this.refuseBlocked(id, hold, named)
    // full: one started by hand (or taken over) hears why; one started again by itself waits for room
    if (hold) return this.refuseFull(id, hold, named, !o.as)
    const ownKind = h?.kind ?? rec!.kind
    // extra flags for this CLI only (SHEP-266): a switch to another CLI has none of the old one's, and a hand-edited
    // setting can't break the launch. The record's own flags survive a resume and a crash's recovery.
    const flags = cleanFlags(ownKind, h?.flags ?? (rec && rec.kind === ownKind ? rec.flags : undefined) ?? (set.kind === ownKind ? set.flags : undefined) ?? []).keep
    if (rec && rec.kind !== ownKind && rec.flags?.length)
      console.info(`shepherdr: ${id} switched its coordinator from ${rec.kind} to ${ownKind}: its extra flags (${flagWords(rec.flags)}) were for ${rec.kind} and were dropped.`)
    const spec: Spec = {
      // Explicit, never undefined: a coordinator runs with the same access a task does on every CLI today, so no CLI
      // silently reads a missing value as 'full' and no CLI starts asking for approvals by accident. Whether it should
      // run on 'ask' instead is a question for the human (docs/tasks.md); today's answer is unchanged: 'full'.
      access: 'full',
      key: id,
      name: c.name,
      kind: ownKind,
      flags,
      // '' is the CLI's own default
      ...(h ? { model: h.model ?? '', effort: h.effort ?? '', set } : {}),
      cwd: c.cwd,
      workspace: c.workspace,
      was: (c as { was?: string }).was,
      tab: c.tab,
      system:
        coordinatorPrompt({ role: this.roleOf(id), name: c.label, path: c.path, machine: NAME, chat: id }, this.places.mode(id)) +
        '\n\n' +
        privatePrompt(this.settings.instructions('coordinator', this.spaceKey(id))),
      env: applyAccountEnv(agentEnv(id, ROOT), ownKind),
    }
    const go = o.restart ? this.agents.restart(spec, o.restart) : this.agents.ensure(spec)
    // a new run counts on its model from now on, before the agent shows it at work there (engine.runs)
    if (key === undefined || !(startsNew || start)) return go
    this.engine.claim(id, { key, space, role: 'coordinator', id })
    return go.finally(() => this.engine.unclaim(id))
  }

  /**
   * A coordinator's first start: the first harness of its chain (its Settings' primary, then its backups in order) with
   * room under the caps and not out (choose.ts). When none has room it does not start: it waits for one, as a task does,
   * and starts once one has room (coordinatorsWaiting). `step`: its place in the chain, 0 on the primary
   */
  private coordinatorStart(id: string, set: Harness): { h: Harness; step: number; skipped: Blocked<unknown>[] } | { blocked: Blocked<unknown>[] } | { full: Blocked<unknown>[] } {
    const space = this.spaceKey(id) ?? ''
    const items = [{ step: 0, h: set }, ...this.engine.backupsFor('coordinator', space || undefined).flatMap((p) => (p.to ? [{ step: p.n, h: backupHarness(p.to, set) }] : []))]
    const c = this.engine.decide(space, this.engine.chainOptions(items), id)
    if ('harness' in c) return { h: c.harness.h, step: c.harness.step, skipped: c.skipped }
    // every model blocked (0 allowed): none starts, and the chat says why
    if (blockedOnly(c)) return { blocked: c.wait }
    // every one left is full or out: it waits for room, never past a cap or onto a provider that is out
    return { full: c.wait }
  }

  /** a start refused because its model is blocked (0 allowed): the chat gets a card that says why and what to change, and
   *  the start fails with the same words (a coordinator's ensure rejects, as an agent's start does) */
  private refuseBlocked(id: string, wait: Blocked<unknown>[], words: (h: unknown) => string): Promise<never> {
    const shown = wait.length ? ` Blocked: ${waitWords(wait, { words, shown: (s) => this.places.shownName(s) })}.` : ''
    const b = blockedWords(wait)
    const text = `Not started: every model it may use is ${b.is}: ${b.fix}${b.at}.${shown}`
    this.capNote(id, text)
    return Promise.reject(new Error(text))
  }

  /** a start refused because every model it may use is full or out: the chat gets a card that says which, and the start
   *  fails with the same words. `waits`: it waits for room and starts once one has it (coordinatorsWaiting), with one card
   *  for the whole wait; else (a start by hand) it is only refused */
  private refuseFull(id: string, wait: Blocked<unknown>[], words: (h: unknown) => string, waits: boolean): Promise<never> {
    const shown = waitWords(wait, { words, shown: (s) => this.places.shownName(s) })
    const text = waits ? `Not started yet: every model it may use is ${waitWhy(wait)}: ${shown}. It starts once one has room.` : this.engine.capRefusal('Not started', wait as Blocked<null>[])
    if (!waits || !this.capWaits.has(id)) this.capNote(id, text)
    if (waits) this.waitForRoom(id, { kind: 'start', at: Date.now() })
    return Promise.reject(new Error(text))
  }

  /** a first start the caps put on a backup: its card says why, and it counts as a takeover for its later backups */
  private startedByCaps(id: string, start: { h: Harness; step: number; skipped: Blocked<unknown>[] }) {
    const first = start.skipped[0]
    if (start.step <= 0) return
    // a start on a backup, by the caps, is marked: the way back takes it to its primary once that has room
    this.capStarts.set(id, { step: start.step })
    this.saveCapStarts()
    this.capNote(id, `Started on ${harnessWords(fitHarness(start.h))}${first ? `: ${capWords(first, (x) => this.places.shownName(x))}` : ''}`)
  }

  /** a card in a chat, for a start the caps decided */
  private capNote(key: string, text: string) {
    const id = `cap:${key}:${Date.now()}`
    this.chats.post(key, { id, card: { id, text } })
    if (this.watched.includes(key)) this.emit('chat', key)
  }

  /** the coordinators a first start put on a backup by the caps (place id, and its step in the chain): the way back takes
   *  them to their primary once idle and the primary has room (backFromCap). Kept in cap-starts.json, so a restart of
   *  Shepherdr still knows which one is on a backup because of a cap */
  private capStarts = new Map<string, { step: number }>(Object.entries(readJson<Record<string, { step: number }>>('cap-starts.json', {})))

  /** the caps' marks as the file keeps them (capStarts) */
  private saveCapStarts() {
    writeJson('cap-starts.json', Object.fromEntries(this.capStarts))
  }

  /** the coordinators that wait for room under the caps (place id → why): a start whose every model is full or out, or a
   *  takeover whose every backup is (`on`: the model it was cut off on; `r`: that cut-off). The way back's pass starts each,
   *  or takes it over, once one has room (coordinatorsWaiting). Kept in cap-waits.json, so a restart of Shepherdr keeps them */
  private capWaits = new Map<string, CapWait>(Object.entries(readJson<Record<string, CapWait>>('cap-waits.json', {})))

  /** a coordinator waits for room from now (capWaits) */
  private waitForRoom(id: string, w: CapWait) {
    this.capWaits.set(id, w)
    writeJson('cap-waits.json', Object.fromEntries(this.capWaits))
  }

  /** a coordinator's wait for room is over (it started, it took over, or something else moved it) */
  private dropWait(id: string) {
    if (this.capWaits.delete(id)) writeJson('cap-waits.json', Object.fromEntries(this.capWaits))
  }

  /**
   * Each coordinator that waits for room (capWaits) starts, or takes its backup over, once one has room: a start once the
   * first of its chain with room is there (or, kept from before, once its own model has room), with what was written to it
   * meanwhile; a takeover the way a cut-off takes one (coordinatorCantGoOn). A wait is over once its place is gone, its
   * coordinator is at work again, or it runs on another model than the one it was cut off on (restarted by hand, or the
   * way back took it to its primary).
   */
  private async coordinatorsWaiting() {
    for (const [id, w] of [...this.capWaits]) {
      const rec = this.agents.record(id)
      const st = this.agents.status(id)
      const moved = w.kind === 'takeover' ? !rec || keyOf(rec.kind, rec.model) !== w.on : !!rec && st !== 'gone'
      if (!this.places.coordinator(id) || st === 'working' || moved) {
        this.dropWait(id)
        continue
      }
      const space = this.spaceKey(id) ?? ''
      if (w.kind === 'takeover') {
        const c = this.coordinatorBackup(id)
        if (!c.chosen || 'wait' in c.chosen) continue
        this.dropWait(id)
        await this.coordinatorCantGoOn(id, w.r).catch((e) => console.error(`shepherdr: ${id}'s backup couldn't take over: ${(e as Error).message}`))
        continue
      }
      const room = rec ? !this.engine.capHold(space, keyOf(rec.kind, rec.model), id) : !('full' in this.coordinatorStart(id, this.settings.harness('coordinator', space || undefined)))
      if (!room) continue
      this.dropWait(id)
      try {
        await this.coordinator(id)
        void this.agents.deliver(id)
      } catch (e) {
        console.error(`shepherdr: couldn't start ${id}'s agent: ${(e as Error).message}`)
      }
    }
  }

  /** whether a model key's provider is out now, and until when: its run-outs (the Summary reads them the same way, for every
   *  model of the provider) and the return watch's outage that has not seen its primary back yet. A primary that answered
   *  a probe (`ok`, with no cut on it since) is back for new starts while the chats still on its backup go back, so an
   *  outage cannot keep itself open through the tasks it put there. The choice skips the provider only when it is out. */
  private outNow(key: string): { until?: string; model?: true } | undefined {
    const now = Date.now()
    // a model an error that passes by itself handed an agent over from is held out for a while: only that model, not its
    // provider's others (a backup of the same provider may be the one that takes over), whatever the run-outs say
    const held = this.returns.heldUntil(key, now)
    const out = this.providerOut(key, now)
    return out ?? (held ? { until: clockWords(held, now, this.settings.zone()), model: true } : undefined)
  }

  /** an error that passes by itself handed an agent over from this model: it is held out of every new start and of the way
   *  back for a while (return.ts Returns.hold, outNow, returnPass), and its chats' wait goes on with the screen */
  private holdModel(h: { kind: string; model?: string }, until: number) {
    this.returns.hold(keyOf(h.kind, h.model), until)
    this.emit('snapshot')
  }

  /** whether the provider of a model key is out: its run-outs and the return watch's outage (outNow) */
  private providerOut(key: string, now: number): { until?: string } | undefined {
    const provider = providerOf(key)
    // a stale open outage (its primary was changed since it was kept) is not an answer about this model either: it is
    // forgotten by reconcileReturns, and ignored here for a Settings write that bypassed it
    const mine = this.returns
      .list()
      .filter(
        (o) =>
          providerOf(keyOf(o.primary.kind, o.primary.model)) === provider &&
          !(o.back === undefined && o.role !== 'reviewer' && !sameModel(o.primary, this.settings.harness(o.role, o.space || undefined, o.level))),
      )
    // a probe that answered is as much an answer as a full way back, even when the run-out had a reset time: the
    // provider answered now, so the reset it promised no longer holds new starts off it
    const backAt = mine.reduce((a, o) => Math.max(a, o.back ?? 0, o.ok ?? 0), 0) || undefined
    const st = this.usage.outOf(provider, now, backAt)
    // the reset its run-out named has come: that mark is over, whatever the return watch's backoff says (it grows to
    // four hours), so a start is not held off until it asks the primary
    const expired = (o: Outage) => o.resetAt !== undefined && o.resetAt <= now
    // `cut(onPrimary)` clears `ok` (return.ts): a cut on the primary puts it out again; one on its backup says nothing
    if (!st.out && !mine.some((o) => o.back === undefined && o.ok === undefined && !expired(o))) return undefined
    return st.out && st.last?.resetAt !== undefined ? { until: clockWords(st.last.resetAt, now, this.settings.zone()) } : {}
  }

  /**
   * Whether the usage of a model key's provider holds a new start of a space off it now (quota-switch.ts): the space's
   * threshold (quota.switchAt, its own value or the machine's or Everywhere's; off by default) against the provider's usable
   * reading, and when its window refills. None while the threshold is off, the provider has no usable reading (no read of its
   * own, its switch off, its last read failed, an API-key login, a stale figure) or no window is at it: it never skips on a
   * reading it cannot trust.
   */
  private quotaNow(key: string, space: string): QuotaHold | undefined {
    return this.quotaAt(key, space ? { space } : 'machine')
  }

  /** the same at any level the Models table has a row for (Everywhere, this machine or a space): the hold a chain cell marks */
  private quotaAt(key: string, level: Level): QuotaHold | undefined {
    const at = switchShare(this.settings.pick('quota.switchAt', level).value)
    if (at === undefined) return undefined
    const now = Date.now()
    const provider = providerOf(key)
    const figure = this.quotas.reading(provider, now)
    const hold = figure ? holdOf(provider, figure, at, now) : undefined
    if (!hold) return undefined
    return hold.resetAt !== undefined ? { ...hold, until: clockWords(hold.resetAt, now, this.settings.zone()) } : hold
  }

  /**
   * The reset that ends this takeover, read once when it is noted: the one the provider's newest run-out named (retry.ts
   * resetOf, kept with the run-out in usage.json), and only where the takeover is itself a run-out — being signed out, or
   * a model that is not there, is no allowance that comes back. Kept on the outage (return.ts) rather than worked out
   * again later: the ledger holds the run-outs of every chat that ran out with it, and none of them says which one this
   * outage's own cut was.
   */
  private resetOfTakeover(why: string, primary: Harness, now = Date.now()): number | undefined {
    if (!runOutOf(why)) return undefined
    return this.usage.outOf(providerOf(keyOf(primary.kind, primary.model)), now).last?.resetAt
  }

  /** an agent between turns, with nothing of its own still running, no try of its own due and nothing it asks you: the
   *  condition of the way back to its primary (goBack's, and the cap's) */
  private idleForBack(key: string) {
    return !this.notIdle(key)
  }

  /**
   * What keeps an agent from being idle for a restart, in words that say it and what it waits for ("its turn is running", until
   * "it is idle"); none when it is between turns with nothing running (idleForBack). Work it left in the background is seen for
   * Claude Code, Antigravity and OpenCode alone (agents.ts ranOn reads their hooks, session files, screens and databases): pi
   * and Codex have nothing that says so, so a restart can cut work of theirs short
   */
  private notIdle(key: string): { why: string; until: string } | undefined {
    const st = this.agents.status(key)
    if (st === 'working') return { why: 'its turn is running', until: 'it is idle' }
    if (st === 'blocked') return { why: 'it waits for your answer', until: 'you have answered' }
    if (st !== 'idle' && st !== 'done' && !(st === 'gone' && this.agents.reachable)) return { why: 'herdr does not show it between turns', until: 'it does' }
    if (this.agents.background(key)) return { why: 'work it started in the background still runs', until: 'that work is over' }
    const r = this.retries.get(key)
    if (r && !r.over) return { why: 'a try of its own is still due after its provider cut it off', until: 'that is settled' }
    if (this.chats.openQuestion(key) || this.chats.openCard(key) || this.chats.startMenuUp(key)) return { why: 'it asks you something', until: 'you have answered' }
    return undefined
  }

  /**
   * A start the caps put on a backup (engine.onBackup, capStarts) goes back to its primary once its agent is idle and the
   * primary has room under the caps: the way back's own rule (backup.watchReturn go back; never mid-turn, never a paused
   * task, never one asking you something), one agent at a time, each taking its room before the next is looked at. A
   * cut-off is the way back's business (goBack), not this one's.
   */
  private async backFromCap() {
    const extra: Run[] = []
    for (const t of this.engine.tasks) {
      if (!t.onBackup || t.held || ended(t) || t.stopped || t.paused || t.archived || !t.worktree) continue
      const space = this.places.space(t.project)?.name
      if (space === undefined || returnMode(this.settings.get('backup.watchReturn', space)) !== 'go back' || !this.idleForBack(`${t.id}/Agent`)) continue
      // a task of a priority with a chain of its own goes back to that chain's primary
      const primary = t.agent ?? this.settings.harness('task', space, this.chainLevelOf(t))
      // the way back to the primary obeys models.minPriority at the task's level, unless the human chose that primary (keptOk)
      const c = this.engine.decide(space, this.engine.chainOptions([{ h: primary, ...this.engine.allowed(t, primary) }]), t.id, extra, undefined, 'strict', this.engine.levelOf(t))
      if ('wait' in c) continue
      extra.push({ key: keyOf(primary.kind, primary.model), space, role: 'task', id: t.id })
      try {
        await this.restart(`${t.id}/Agent`, primary, false, 'room')
      } catch (e) {
        console.error(`shepherdr: couldn't move ${t.id} back to its primary: ${(e as Error).message}`)
      }
    }
    for (const id of [...this.capStarts.keys()]) {
      if (!this.places.coordinator(id) || !this.agents.record(id)) {
        this.capStarts.delete(id)
        this.saveCapStarts()
        continue
      }
      const space = this.spaceKey(id)
      if (returnMode(this.settings.get('backup.watchReturn', space || undefined)) !== 'go back' || !this.idleForBack(id)) continue
      const primary = this.settings.harness('coordinator', space || undefined)
      const c = this.engine.decide(space ?? '', this.engine.chainOptions([{ h: primary }]), undefined, extra, undefined, 'strict')
      if ('wait' in c) continue
      extra.push({ key: keyOf(primary.kind, primary.model), space: space ?? '', role: 'coordinator', id })
      try {
        await this.restartCoordinator(id, primary, undefined, 'room')
        this.capStarts.delete(id)
        this.saveCapStarts()
      } catch (e) {
        console.error(`shepherdr: couldn't move ${id} back to its primary: ${(e as Error).message}`)
      }
    }
  }

  /** whether a move is on its way now (moveByPriority), so two never run at once: they would start the same agent twice */
  private levelMoving = false

  /**
   * A task whose priority was raised moves onto its priority's models at a safe point (engine.ts levelMove): the way back's
   * own conditions (idleForBack: between turns, nothing running in the background, no try of its own due, nothing it asks
   * you) and one more of its own, that it is not in a review round or on its way into main (machineryHoldsAgent: its
   * agent is never parked while the task's machinery gives it its next word), under the caps as a strict choice reads them
   * (the model lists, models.maxAtOnce, the quota switch, an outage), one task at a time, each taking its room before the
   * next is looked at. A task the target cannot take now stays where it is, and its row says so (levelMoveWords); it moves
   * once the target has room. Unlike backFromCap it does not ask `backup.watchReturn`: that setting is about a provider's
   * outage, and a raise of priority is none.
   */
  async moveByPriority() {
    if (this.levelMoving) return
    this.levelMoving = true
    try {
      const plus: Run[] = []
      for (const t of [...this.engine.tasks]) {
        if (!t.levelMove) continue
        // a mark that no longer holds (priority changed, done, already there) is taken off here
        const to = this.engine.levelMoveTarget(t, true)
        if (!to || this.levelMoveWait(t, to, plus)) continue
        const space = this.places.space(t.project)?.name ?? ''
        plus.push({ key: keyOf(to.kind, to.model), space, role: 'task', id: t.id })
        try {
          await this.moveToLevel(t.id)
        } catch (e) {
          console.error(`shepherdr: couldn't move ${t.id} onto its priority's models: ${(e as Error).message}`)
        }
      }
    } finally {
      this.levelMoving = false
    }
  }

  /**
   * Why a task's agent cannot move onto its priority's models now, and until when: the task is paused, stopped or not started,
   * the target's CLI is not installed here or Settings name a model or effort it does not have (the restart refuses both before
   * it stops anything, so a move that can only fail waits here instead, once and in words, and is neither tried nor logged
   * every pass), its agent is not idle (notIdle), its machinery has the agent (a review round, its way into main), or the
   * target is full or blocked under the caps. None when it can move now. `plus`: the runs this pass moved already, which count
   * against a cap
   */
  levelMoveWait(t: TaskRec, to: Harness, plus: Run[] = []): { why: string; until: string } | undefined {
    if (t.paused) return { why: 'it is paused', until: 'you resume it' }
    if (t.stopped) return { why: 'it is stopped', until: 'it is started again and idle' }
    if (t.held || !t.worktree) return { why: 'it has not started', until: 'it has started' }
    const name = CLI_NAME[to.kind] ?? to.kind
    if (!this.engine.installed(to.kind)) return { why: `${name} isn't installed on this machine`, until: `${name} is installed here` }
    const problem = harnessProblem(to)
    if (problem) return { why: problem.replace(/\.$/, ''), until: `Settings name models ${name} has` }
    const busy = this.notIdle(`${t.id}/Agent`)
    if (busy) return busy
    if (this.engine.machineryHoldsAgent(t)) return { why: 'a review round, or its way into main, is under way', until: 'that is over' }
    const space = this.places.space(t.project)?.name ?? ''
    const c = this.engine.decide(space, this.engine.chainOptions([{ h: to }]), t.id, plus, undefined, 'strict', this.engine.levelOf(t))
    if ('wait' in c) return { why: this.engine.capHoldWords(c.wait as unknown as Blocked<null>[]), until: `${harnessWords(fitHarness(to))} has room` }
    return undefined
  }

  /** a task's pending move in words, for its row: where it moves, and until when (none when no move waits) */
  private levelMoveWords(t: TaskRec): string | undefined {
    const to = this.engine.levelMoveTarget(t)
    if (!to || !t.levelMove) return undefined
    const wait = this.levelMoveWait(t, to)
    return `Moves to ${harnessWords(fitHarness(to))}, its ${t.levelMove.level} priority's models, ${wait ? `once ${wait.until}: ${wait.why}` : 'within seconds: it is idle'}.`
  }

  /**
   * Move a task's agent onto its priority's models now: the restart (it interrupts a turn in progress, reaps what runs in its
   * pane, resumes its session on the same CLI or hands over to another) with the target the pending move names, and the
   * priority as the reason it tells the agent and the chat. The watcher calls it at a safe point; `task priority … --now`
   * at once. Refused, before anything stops, when the target is full or blocked.
   */
  async moveToLevel(id: string): Promise<string> {
    const t = this.engine.task(id)
    const m = t?.levelMove
    if (!t || !m) throw new Error(`${id} has no move to its priority's models waiting.`)
    const to = this.engine.levelMoveTarget(t, true)
    if (!to) throw new Error(`${id} has nothing to move: its agent already runs on its priority's models, or its priority names none.`)
    return this.restart(`${t.id}/Agent`, to, false, undefined, { priority: m.level, ...(m.by ? { by: m.by } : {}), ...(m.why ? { why: m.why } : {}) })
  }

  /** a coordinator started again on this CLI, model and effort: the same CLI resumes its session, another takes over
   *  with its role's prompt and the chat's last words. Its tasks go on as they are; a card in its chat marks it. A
   *  backup's own start (`backup`: the reason its agent can't go on) says so in the card and in what it is told, and so
   *  does one going back to its primary model, which answers again (`back`, return.ts) */
  private async restartCoordinator(id: string, to: Harness, backup?: string, back?: BackWhy) {
    if (!this.places.coordinator(id)) throw new Error(`No space ${id}`)
    if (!this.engine.installed(to.kind)) throw new Error(`${CLI_NAME[to.kind] ?? to.kind} isn't installed on this machine.`)
    const h = fitHarness(to)
    const words = harnessWords(h)
    const from = this.agents.record(id)?.kind
    const them = CLI_NAME[from ?? ''] ?? from ?? 'Its agent'
    // read once its turn has stopped: what it said meanwhile counts
    const first = async () => {
      await this.agents.stopTurn(id)
      if (!from) return undefined
      if (backup) {
        if (from === h.kind) return hidden(backupKeptLine({ on: words, why: backup }), 'restart')
        return hidden(coordinatorHandOverLine({ from: them, why: backup, tasks: this.openTasks(id), chat: recentChat(this.chats.chat(id).messages, them) }), 'restart')
      }
      return from === h.kind
        ? hidden(resumedLine(words, back), 'restart')
        : hidden(restartLine({ from: them, to: words, back: !!back, room: back === 'room', chat: recentChat(this.chats.chat(id).messages, them) }), 'restart')
    }
    await this.coordinator(id, { as: h, restart: first })
    // it runs again: whatever it waited for under the caps is over
    this.dropWait(id)
    const card = `${backup ? 'takeover' : 'restart'}:${id}:${Date.now()}`
    const text = backup ? backupCardWords({ from: them, to: CLI_NAME[h.kind] ?? h.kind, words, same: from === h.kind, why: backup }) : back ? wentBackCardWords(words, back) : `Restarted on ${words}`
    this.chats.post(id, { id: card, card: { id: card, restart: true, text } })
    if (this.watched.includes(id)) this.emit('chat', id)
    return words
  }

  /** a space's tasks that are not done, one line each, for its coordinator's backup agent: they go on as they are */
  private openTasks(id: string) {
    return this.engine.tasks
      .filter((t) => t.project === id && !t.closed && !t.merged && !t.landing)
      .slice(0, 20)
      .map((t) => `${t.id} ${t.title}`)
  }

  /** the priority whose own chain a task's agent reads (Settings → Models → Priority): none for Normal's chain, and for a
   *  priority that sets none and so follows it. The way back keeps an outage per chain: one task's primary is its priority's */
  private chainLevelOf(t: TaskRec): RaisedLevel | undefined {
    return raisedLevelOf(this.engine.chainLevel(t, 'task'))
  }

  /** a coordinator (its place id) or a task's agent (ID/Agent) restarted: its role and space, what it runs on, what
   *  Settings say for it now (a task's: its priority's chain where it has one) and what Settings said when it last
   *  started on them */
  private restartable(key: string) {
    const t = key.includes('/') ? this.engine.task(key.split('/')[0]) : undefined
    if (key.includes('/') && !t) throw new Error('No such task.')
    if (!t && !this.places.coordinator(key)) throw new Error('No such place.')
    const role = t ? ('task' as const) : ('coordinator' as const)
    const space = t ? this.places.space(t.project)?.name : this.spaceKey(key)
    const level = t ? this.chainLevelOf(t) : undefined
    const want = this.settings.harness(role, space, level)
    const r = this.agents.record(key)
    const on: Harness = r ? { kind: r.kind, model: r.model, effort: r.effort, flags: r.flags } : (t?.agent ?? want)
    return { t, role, space, want, on, set: r?.set, level }
  }

  /** what the restart sheet's rooms are read from (rooms.ts): the runs now without the chat's own (`except`: a task's id or
   *  a coordinator's key), the limits at this machine and at its space, what is out, and the providers' quotas */
  private roomInput(space: string, except: string): RoomInput {
    const quotas = new Map(this.summaryNow().providers.map((p) => [p.provider, p.quota]))
    const alertAt = this.quotas.summary().alertAt
    return {
      space,
      runs: this.engine.runs(except),
      machine: this.settings.maxAtOnce(),
      own: this.settings.maxAtOnce(space),
      out: (key) => this.engine.outNow?.(key),
      unavailable: excludedKey,
      noModels: noModelsKey,
      quota: (provider) => quotas.get(provider),
      ...(alertAt !== undefined ? { alertAt } : {}),
      shown: (x) => this.places.shownName(x),
      // a blocked model's Unblock in the sheet: the caps entry at 0, at the level it is set at, with the level's own text to
      // write it with (the summary's caps: the same the cap editors write)
      unblockAt: (key) => {
        const entry = unblockOfEntry(this.settings, this.places.shownName(space), space, key)
        return entry ? { ...entry, caps: capsTextOf(this.settings, this.matrixSpaces(), HOST) } : undefined
      },
    }
  }

  /** the calm hint a chat shows once Settings for its role say other than what its agent runs on */
  private restartHintOf(key: string) {
    try {
      const x = this.restartable(key)
      if (!this.agents.record(key) || (x.t && (ended(x.t) || x.t.archived))) return undefined
      return restartHint(x.on, x.set, x.want)
    } catch {
      return undefined
    }
  }

  /**
   * `shepherdr restart --all` and the places list's own item: every coordinator of this machine's places whose agent
   * runs on other than what its Settings say now (the very comparison a chat's hint makes), one at a time and exactly
   * as a single restart does, never stopping at one that fails. A task's agent is its own to restart, and another
   * machine's coordinator belongs to its machine: neither is touched here, and the words say so.
   */
  private async restartAllCoordinators() {
    const rows: RestartAllRow[] = []
    for (const p of this.placeList()) {
      // another machine's place: its own coordinator's to restart
      if (this.peers?.owner(p.id)) continue
      // nothing to restart: it agrees, or it was never started (its first start will be on what Settings say)
      if (!this.restartHintOf(p.chat)) {
        try {
          const on = harnessWords(fitHarness(this.restartable(p.chat).on))
          rows.push({ name: p.name, state: 'same', on, ...(this.agents.record(p.chat) ? {} : { idle: true }) })
        } catch (e) {
          rows.push({ name: p.name, state: 'failed', error: (e as Error).message })
        }
        continue
      }
      // a turn at work is stopped first, inside the same restart a single one runs: the line says it was
      const interrupted = this.agents.status(p.chat) === 'working'
      try {
        const on = await this.restart(p.chat, {})
        rows.push({ name: p.name, state: 'restarted', on, ...(interrupted ? { interrupted } : {}) })
      } catch (e) {
        rows.push({ name: p.name, state: 'failed', error: (e as Error).message })
      }
    }
    const count = (state: RestartAllRow['state']) => rows.filter((r) => r.state === state).length
    // the ones that could not, by name: the row in the app says which beside the count (the full lines go to the CLI)
    const failures = rows.filter((r): r is Extract<RestartAllRow, { state: 'failed' }> => r.state === 'failed').map((r) => r.name)
    return { out: restartAllWords(rows, this.otherMachines()), restarted: count('restarted'), same: count('same'), failed: failures.length, failures }
  }

  /** the other machines' places, named for `restart --all`: theirs are not restarted from here */
  private otherMachines() {
    return (this.peers?.list() ?? []).map((l) => {
      const name = l.snap?.machines?.find((x) => x.machine === l.rec.machine)?.name ?? l.rec.machine
      const places = (l.snap?.places ?? []).filter((x) => !x.home).map((x) => x.name)
      return places.length ? `${name} (${places.join(', ')})` : name
    })
  }

  /** start a coordinator or a task's agent again, on Settings' CLI, model and effort or these; save: as its space's
   *  Settings too; back: Shepherdr takes it back to its primary, which answers again (return.ts), not the human */
  private async restart(key: string, to: Partial<Harness>, save = false, back?: BackWhy, moved?: PriorityMove) {
    const x = this.restartable(key)
    const requested = { ...x.want, ...to, kind: to.kind ?? x.want.kind }
    const problem = harnessProblem(requested)
    if (problem) throw new Error(problem)
    const h = fitHarness(requested)
    // refused before anything is saved
    if (x.t && ended(x.t)) throw new Error(`${x.t.id} is Done already: it has no agent to restart.`)
    if (x.t && !x.t.worktree) throw new Error(`${x.t.id} hasn't started yet: it starts on what its brief says.`)
    if (!this.engine.installed(h.kind)) throw new Error(`${CLI_NAME[h.kind] ?? h.kind} isn't installed on this machine.`)
    // a model full or blocked under the caps is refused before anything is saved or stopped (its own run aside)
    const hold = this.engine.capHold(x.space ?? '', keyOf(h.kind, h.model), x.t ? x.t.id : key)
    if (hold) throw new Error(this.engine.capRefusal('Not restarted', hold))
    if (save) {
      const at = x.space ? { space: x.space } : ('machine' as const)
      // the keys that name this role's primary: a task of a priority with a chain of its own saves that chain's primary
      const keys = x.level ? levelPair('task', x.level, 0) : { cli: `${x.role}.agent`, model: `${x.role}.model`, effort: `${x.role}.effort` }
      for (const [k, v] of [
        [keys.cli, CLI_NAME[h.kind] ?? h.kind],
        [keys.model, h.model ?? 'default'],
        [keys.effort, h.effort ?? 'default'],
      ])
        if (this.settings.pick(k, at).value !== v) {
          const r = this.settings.set(k, v, at)
          if (!r.ok) throw new Error(r.error ?? `Couldn't save ${k}`)
          this.settingChanged(k)
        }
    }
    const words = x.t ? await this.engine.restart(x.t.id, h, back, moved) : await this.restartCoordinator(key, h, undefined, back)
    // you started it again yourself, or it went back to its primary: a backup may go in once more the next time it
    // can't go on (a task keeps its own, unless it went back: engine.ts restart)
    if (!x.t) this.agents.markTookOver(key, undefined)
    // the model it now runs on is one of the human's picks: first among the recent ones (only one a CLI lists, never
    // a word typed before its list was read). Going back to its primary is no pick of theirs
    const picked = h.model && !back && !moved ? findModel(h.kind, h.model) : undefined
    if (picked) rememberModel(h.kind, picked.id)
    this.emit('snapshot')
    this.emit('chat', key)
    return words
  }

  /**
   * Change a running agent's model/effort through its own CLI, without a restart (SHE-45): the same pane, session,
   * turn and worktree. A CLI with no mid-session switch (OpenCode, agy), a different CLI, or one busy with a turn
   * keeps today's restart instead. Every field the CLI says it changed is read back from the agent's own chat (its
   * log, through that CLI's reader — the chat window's own path) before this reports success; a failed switch is put
   * back to what it started on, with the same proof, so no half-applied mix is left behind.
   */
  /** a file in the CLI's own home on the agent's machine (CLAUDE_CONFIG_DIR decides which one) */
  private agentPath(rel: string, kind: string, env?: Record<string, string>) {
    return join(claudeConfigDirFor(kind, env), basename(rel))
  }

  private async readAgentFile(rel: string, kind: string, env?: Record<string, string>): Promise<string | null> {
    const r = await run(['cat', this.agentPath(rel, kind, env)])
    return r.code === 0 ? r.out : null
  }

  private async writeAgentFile(rel: string, text: string, kind: string, env?: Record<string, string>): Promise<void> {
    await run(['sh', '-c', 'cat > "$1"', 'shepherdr', this.agentPath(rel, kind, env)], { stdin: text })
  }

  private async liveSwitch(key: string, pick: { kind: string; model?: string; effort?: string }, injected?: SwitchIO) {
    const x = this.restartable(key)
    const requested = fitHarness({ kind: pick.kind, model: pick.model ?? '', effort: pick.effort ?? '' })
    const fallback = async () => ({ on: await this.restart(key, requested), live: false })
    // a switch can only be proved when its target is a concrete id/level the CLI's log will name. Resolve "Default"
    // to what this CLI really serves; where it cannot be named, the restart path is the honest one.
    const to = { ...requested }
    if (!to.model) {
      const def = modelsOf(requested.kind)?.default
      if (!def) return fallback()
      to.model = def
    }
    if (!to.effort) {
      const eff = findModel(to.kind, to.model)?.effort
      if (eff) to.effort = eff
    }
    this.chats.pull(key)
    const runtime = this.chats.chat(key).agent?.runtime
    // the model id from the log is taken as it is: two providers can serve the same bare name, and resolving it by
    // suffix would compare against the wrong provider and prove the wrong switch
    const from = {
      kind: x.on.kind,
      model: x.on.model || runtime?.model || '',
      effort: x.on.effort || runtime?.effort || '',
    }
    if (x.t && ended(x.t)) throw new Error(`${x.t.id} is Done already: it has no agent to switch.`)
    if (!this.engine.installed(to.kind)) throw new Error(`${CLI_NAME[to.kind] ?? to.kind} isn't installed on this machine.`)
    if (!liveOK(to.kind) || !liveOK(from.kind) || to.kind !== from.kind) return fallback()
    // a catalog default is a guess, not what this agent was observed on: without both starting values there is no
    // honest way to put a failed switch back, so this is the restart decision again
    if (!from.model || !from.effort) return fallback()
    // the same Settings → Models → Limits & usage that a restart obeys: a full or blocked model is never switched to
    const hold = this.engine.capHold(x.space ?? '', keyOf(to.kind, to.model), x.t ? x.t.id : key)
    if (hold) throw new Error(this.engine.capRefusal('Not restarted', hold))
    const st = this.agents.status(key)
    if (st === 'working') throw new Error("It's busy with a turn. Switch once it's done, or stop it first.")
    if (st === 'blocked') throw new Error("It's waiting on a question. Answer it, then switch.")
    if (st === 'gone') throw new Error("Its agent isn't running. Start it, then switch.")
    const io: SwitchIO =
      injected ??
      (() => {
        const pane = this.agents.info(key)?.pane_id
        if (!pane) throw new Error("Its terminal isn't there any more. Restart it instead.")
        return {
          send: async (text) => {
            const r = await this.agents.send(key, text, { command: true })
            if (r.waiting) throw new Error("It couldn't take the command now.")
          },
          keys: async (...keys) => this.agents.keys(key, keys),
          screen: async () => herdr.read(pane, 'text', 300).catch(() => ''),
          // the chat window's own read: new lines through the CLI's reader, then the launch's runtime from sessionRuntime
          chat: async () => {
            this.chats.pull(key)
            const runtime = this.chats.chat(key).agent?.runtime
            return { model: runtime?.model, effort: runtime?.effort }
          },
          sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
          // the CLI saves /model and /effort as defaults for new sessions too: read and put back only what it touched
          readFile: (rel) => this.readAgentFile(rel, to.kind, this.agents.record(key)?.env),
          writeFile: (rel, text) => this.writeAgentFile(rel, text, to.kind, this.agents.record(key)?.env),
        }
      })()
    const names = Object.fromEntries((modelsOf(to.kind)?.models ?? []).map((m) => [m.id, m.label]))
    const changed = await switchLive(io, to.kind, from, to, names)
    // proof first, record second: nothing moves if the chat did not report the new model and effort
    this.agents.switched(key, changed)
    if (x.t) this.engine.switched(x.t.id)
    const picked = changed.model ? findModel(to.kind, changed.model) : undefined
    if (picked) rememberModel(to.kind, picked.id)
    this.emit('snapshot')
    this.emit('chat', key)
    return { on: harnessWords({ kind: to.kind, model: to.model, effort: to.effort }), live: true }
  }

  /** a coordinator that runs outside its folder (another machine's started in the main machine's path for it, where
   *  that machine had no such folder, or a home space's that was its machine's coordinator): started again in its own,
   *  with its session, once its turn is over */
  private reseat(key: string) {
    const c = key.includes('/') ? null : this.places.coordinator(key)
    const r = this.agents.record(key)
    const st = this.agents.status(key)
    if (!c || !c.home || !r || r.cwd === c.cwd || this.reseating.has(key) || (st !== 'idle' && st !== 'done') || this.agents.background(key)) return
    this.reseating.add(key)
    this.agents
      .finish(key)
      .then(() => this.coordinator(key))
      .catch(() => undefined)
      .finally(() => this.reseating.delete(key))
  }

  /** an agent Shepherdr keeps running: a space's coordinator it started, or a task's agent while its task goes on */
  private keepsRunning(key: string) {
    const r = this.agents.record(key)
    if (!r || r.finished || this.agents.busy(key) || this.reseating.has(key) || this.peers?.owner(key)) return false
    // a start that failed is the human's to try again by writing to it: a relaunch would only say the same error twice
    if (this.engine.startFailedAt(key) !== undefined) return false
    if (!key.includes('/')) return !!this.places.coordinator(key)
    return this.engine.mayRetry(key) && !!this.engine.task(key.split('/')[0])?.worktree
  }

  /**
   * Coordinators and task agents that stopped, or run without the files Shepherdr starts them with now (herdr restored
   * an older command after it restarted): started again, resuming their session, a few times at most (revive.ts)
   */
  async revive(now = Date.now()) {
    if (!this.agents.reachable || now - this.agents.lastReach > 10_000) return
    for (const key of Object.keys(this.agents.records)) {
      if (this.reviving.has(key)) continue
      if (!this.keepsRunning(key)) {
        this.revivals.skip(key)
        continue
      }
      const why = await this.agents.wrong(key)
      if (why === null) continue
      if (!why) {
        this.revivals.fine(key, now)
        this.reviveHeld.delete(key)
      } else if (this.reviveWaits(key)) this.revivals.skip(key)
      else {
        this.reviveHeld.delete(key)
        const go = this.revivals.seen(key, now)
        if (go === 'go') void this.relaunch(key, why)
        else if (go === 'give-up') this.gaveUp(key, why)
      }
    }
  }

  /** the stopped agents that wait for room on their model before they are started again (reviveWaits): one card each */
  private reviveHeld = new Set<string>()

  /**
   * An agent that stopped, whose model is full now: it is started again once a slot is free, and the wait counts no try
   * (revive), so it is never given up for it. Its chat says so once. A blocked model is tried as before (refused, so the
   * human hears it); an agent that runs (one on outdated settings) frees its own run as it starts again.
   */
  private reviveWaits(key: string) {
    const r = this.agents.record(key)!
    const t = key.includes('/') ? this.engine.task(key.split('/')[0]) : undefined
    const space = t ? (this.places.space(t.project)?.name ?? '') : (this.spaceKey(key) ?? '')
    const hold = this.engine.capHold(space, keyOf(r.kind, r.model), t ? t.id : key)
    if (!hold || allBlocked(hold)) return false
    if (!this.reviveHeld.has(key)) {
      this.reviveHeld.add(key)
      this.capNote(key, `Its agent stopped, and starts again once its model has room: ${this.engine.capHoldWords(hold)}.`)
    }
    return true
  }

  /**
   * A start that never becomes a turn: a CLI that exited before its first turn, a resume whose session is gone, or an
   * agent stopped on a startup screen of its own (folder trust, the theme, signing in, a model that isn't there, pi's
   * start screen). No hook and no log tells those, so its screen does (start.ts, and screen.ts for reading it). Read for
   * every launch until it either reports a turn or is settled, and settled once: one card, one error.
   *
   * The screen is only read while it can still be a start: herdr is not finishing the launch, no turn has begun, and
   * herdr does not see the agent at work. A moving screen is a slow start and is left alone, however long it takes.
   */
  async watchStarts(now = Date.now()) {
    if (!this.agents.reachable || now - this.agents.lastReach > 10_000) return
    for (const [key, r] of Object.entries(this.agents.records)) {
      if (r.finished || this.watchingStarts.has(key) || this.agents.busy(key)) continue
      this.watchingStarts.add(key)
      try {
        await this.lookStart(key, now)
      } catch (e) {
        if (BOX) console.error(`shepherdr: reading ${key}'s start: ${(e as Error).message}`)
      } finally {
        this.watchingStarts.delete(key)
      }
    }
  }

  private async lookStart(key: string, now: number) {
    const r = this.agents.record(key)
    if (!r) return
    // it began its turn in this launch: no start any more, nothing left to read (a new launch is a new start)
    if (this.begunStarts.get(key) === r.started) return
    // back on a session from before, past its settle: no read of herdr or its log is worth anything there
    if (r.resumed && now - r.started >= RESUME_SETTLE) return
    const st = this.agents.status(key)
    // at work, on a menu herdr sees, or done: no start any more
    const begun = st === 'working' || st === 'blocked' || st === 'done' || this.chats.begunSince(key, r.started)
    if (begun) this.begunStarts.set(key, r.started)
    const info = this.agents.info(key)
    const pending = !!info?.launch_pending
    // herdr's word on what runs in its pane: exited, gone, unknown (null) or fine
    const wrong = begun || pending ? undefined : await this.agents.wrong(key)
    // its screen, from the pane it started in: herdr drops a name it was never asked for, and its pane is still the
    // only witness of what it printed
    // its own record first: a hand-over can leave an older agent pane in the space, and a start screen read from that
    // one is a false needs-you while the new agent works (SHE-185/184/182)
    const pane = r.lastPane ?? info?.pane_id
    // a launch that never opened a pane and threw nothing of its own has nothing to say: no start ever happened
    if (!pane && !r.startError && wrong === 'gone') return
    const screen = !begun && !pending && wrong !== null && pane ? await herdr.visible(pane).catch(() => '') : ''
    // a relaunch may have begun while herdr answered: that is a new launch, and the next look reads it
    if (this.agents.record(key)?.started !== r.started) return
    const card = this.chats.startMenuUp(key)
    const step = this.starts.look(
      key,
      { started: r.started, wrong, pending, begun, prior: !!r.resumed, screen, resumed: !!r.resumed, waits: this.agents.waiting(key).length > 0, card, error: r.startError },
      now,
    )
    await this.startStep(key, step)
  }

  /** what a look at a start means: nothing, a card of its screen, or an error in the chat */
  private async startStep(key: string, step: StartStep) {
    const r = this.agents.record(key)
    if (step.do === 'wait' || !r) return
    const cli = CLI_NAME[r.kind] ?? r.kind
    if (step.do === 'card') {
      // what the CLI asks is the card's title; nothing to choose, its own words are still the card (Open terminal is
      // the way on). The same screen looked at again says nothing new
      const menu = step.menu.choices.length ? step.menu : { ...step.menu, title: `${cli} is waiting on its screen` }
      if (!this.chats.showStartMenu(key, menu)) return
      this.emit('chat', key)
      this.engine.screenCard(key)
      return
    }
    // its screen moved on: the card of it goes, and the next screen is read as a card of its own
    if (step.do === 'clear') {
      if (this.chats.clearStartMenu(key)) this.emit('chat', key)
      return
    }
    // its session is gone: a new one, with its brief, says so in the chat (and the start is not a failure)
    if (step.fresh) return this.startFresh(key, cli)
    // a task shows it as an error instead of working; a coordinator's chat says it, as its own failed start
    this.engine.startFailed(key, startWords(r.kind, step.why), r.started)
    this.emit('chat', key)
  }

  /** a resume found no session: the same start without one, its brief again, and the chat says why */
  private async startFresh(key: string, cli: string) {
    const r = this.agents.record(key)
    if (!r) return
    const started = r.started
    delete r.sessionId
    r.fresh = true
    this.agents.save()
    const id = `start-fresh:${key}:${started}`
    this.chats.post(key, { id, card: { id, text: `Its earlier session was gone, so ${cli} started a new one.` } })
    this.emit('chat', key)
    try {
      // the CLI is not in that pane any more: closed, and started again where its work is
      await this.agents.relaunch(key, true, () => (key.includes('/') ? this.engine.resume(key.split('/')[0], true) : this.coordinator(key)))
    } catch (e) {
      this.engine.startFailed(key, startWords(r.kind, (e as Error).message), started)
      this.emit('chat', key)
    }
    this.emit('snapshot')
  }

  private async relaunch(key: string, why: Wrong) {
    this.reviving.add(key)
    // read before it starts: its status once started says it is idle
    const working = this.agents.wasWorking(key) || this.revivals.wasWorking(key)
    try {
      console.error(`shepherdr: ${key}'s agent ${why === 'stale' ? 'runs on outdated settings' : 'stopped'}: starting it again`)
      // its pane still holds it, or its shell: herdr would count that as running
      await this.agents.relaunch(key, why !== 'gone', () => (key.includes('/') ? this.resumeTaskAgent(key) : this.coordinator(key)))
      // it started again; one whose start failed says so instead, and nothing goes into an agent that isn't there
      if (working && this.engine.startFailedAt(key) === undefined) await this.agents.send(key, hidden(relaunchedLine(), 'restart'))
    } catch (e) {
      console.error(`shepherdr: couldn't start ${key}'s agent again: ${(e as Error).message}`)
    } finally {
      this.reviving.delete(key)
      this.emit('snapshot')
    }
  }

  /** started again a few times and still not right: its chat says so, with an alert */
  private gaveUp(key: string, why: Wrong) {
    const id = `revive:${key}:${Date.now()}`
    const what = why === 'stale' ? 'keeps running on outdated settings' : 'stopped'
    this.chats.post(key, { id, card: { id, text: `Its agent ${what}, and starting it again didn't help. Restart it from ⋯ → Restart agent.` } })
    if (this.watched.includes(key)) this.emit('chat', key)
    this.alert({
      id: randomUUID(),
      from: 'Shepherdr',
      title: `${this.chatName(key)} stopped`,
      body: `Its agent ${what}, and Shepherdr couldn't start it again.`,
      go: { place: key, focus: id },
      tag: `revive:${key}`,
    })
  }

  /** its own retry state, before anything on the screen: OpenCode's status/messages where its version has them, then
   *  the waiting line every CLI prints. Reading a screen of an agent with no pane gives nothing, as it should. */
  private async readLoop(key: string, rec: AgentRecord, now: number): Promise<LoopState | undefined> {
    if (rec.kind === 'opencode' && rec.sessionId) {
      const fromApi = await opencodeRetry(rec.sessionId, rec.cwd, undefined, now).catch(() => undefined)
      if (fromApi) return fromApi
    }
    return screenRetry(await this.agents.screenText(key), now, rec.kind)
  }

  /**
   * A provider retrying inside a CLI's turn never ends it, so no cut reaches checkCut and no backup goes in. Read the
   * agents that herdr says are working, feed what their CLI says to the same retry policy, and clear a loop that
   * stopped: the handover that follows (engine.ts cantGoOn, coordinatorCantGoOn) closes the old pane, so two agents
   * never run on one task. One pass at a time; a slow CLI read never holds another agent's state back.
   */
  async watchRetryLoops(now = Date.now()) {
    if (this.looping) return
    this.looping = true
    try {
      for (const [key, rec] of Object.entries(this.agents.records)) {
        if (this.peers?.owner(key)) continue
        if (this.agents.status(key) !== 'working') {
          // a blocked or idle agent can no longer wait in a provider retry: a stale line must not stay on its row
          this.retries.loopEnded(key)
          continue
        }
        if (!key.includes('/') && !this.places.coordinator(key)) continue
        const state = await this.loopReader(key, rec, now).catch(() => undefined)
        if (state) this.retries.loop(key, state, now)
        else this.retries.loopEnded(key)
      }
    } finally {
      this.looping = false
    }
  }

  /** a cut waiting cannot fix, read at once without its CLI's settle: out of allowance or credit, signed out, or one
   *  response a filter refused (retry.ts loopError's at-once set). Agy gives its failed requests a settle (its reader's
   *  settleMs) because it often goes on by itself; a quota that resets in days never clears in that half minute, and
   *  sitting it out left the task looking done-and-waiting on you while a restart in the window lost the cut for good
   *  (SHE-221: the coordinator's hand restart at +30 s, 148 ms before the settle ran out) */
  private cutNow(key: string): Cut | undefined {
    if (!this.agents.record(key) || this.peers?.owner(key)) return undefined
    const raw = this.chats.cutOff(key, false)
    if (!raw) return undefined
    const e = providerError(raw.text, raw.code, raw.status, raw.retryAfterMs ? raw.at + raw.retryAfterMs : undefined)
    if (!(e.blocked || runOutOf(e.reason) || e.reason === 'Signed out')) return undefined
    // a reset inside the settle window is the CLI's own retry's to clear: keep the settle then, and let the cut
    // stand only if the error still stands when it runs out
    const resetAt = raw.retryAfterMs ? raw.at + raw.retryAfterMs : resetOf(raw.text, raw.at, this.settings.zone())?.at
    return resetAt !== undefined && resetAt - Date.now() < 60_000 ? undefined : raw
  }

  /** what cut off an agent's last turn, if its log says the provider did */
  private checkCut(key: string): Cut | undefined {
    if (!this.agents.record(key) || this.peers?.owner(key)) return undefined
    const cut = this.chats.cutOff(key) ?? this.cutNow(key)
    this.retries.seen(key, cut)
    return cut
  }

  /** its turn ended: its log may only say now what cut it off (OpenCode's mirror copies the failure seconds later). One
   *  the log already names is no reason to look again */
  private watchLateCut(key: string, cut?: Cut) {
    if (cut || !this.agents.record(key) || this.peers?.owner(key)) return
    this.lateCuts.set(key, Date.now() + this.lateCutFor)
  }

  /** the cuts a chat's log had not said yet when its turn ended are looked for again each second, however its log grows.
   *  Once one is read it is the retry's own from there (its nudge, or what clears it), never looked at twice */
  private lookForLateCut(now = Date.now()) {
    for (const [key, until] of [...this.lateCuts]) {
      const st = this.agents.status(key)
      // Back at work (its CLI went on by itself, or a new turn began): it may still end in the cut being waited for
      // (agy's own retry of the failed request flickers working between its tries), and a working spell the status
      // events never relayed — told and read apart (agents.ts tell) — must not lose it. Held open while it works;
      // the status handler arms again at its next turn end in any case
      if (st === 'working') {
        this.lateCuts.set(key, now + this.lateCutFor)
        continue
      }
      // Waiting on a menu: only a cut waiting cannot fix leaves now; the rest is looked at when the menu is answered
      // and the turn ends (the handler arms again then)
      if (st === 'blocked') {
        if (this.cutNow(key)) {
          this.checkCut(key)
          this.lateCuts.delete(key)
        } else if (now > until) this.lateCuts.delete(key)
        continue
      }
      // its window is over: nothing more to look for
      if (now > until) {
        this.lateCuts.delete(key)
        continue
      }
      if (this.checkCut(key)) this.lateCuts.delete(key)
    }
  }

  /** an agent can't go on by itself: its backup agent takes over once (a task's engine.ts cantGoOn, a coordinator's
   *  below), or it waits for you in its chat, with an alert */
  private cannotGoOn(key: string, r: Retry) {
    if (key.includes('/')) return void this.engine.cantGoOn(key.split('/')[0], r.reason, r.lasting, r.blocked, r.holdUntil).catch(() => undefined)
    void this.coordinatorCantGoOn(key, r).catch(() => undefined)
  }

  /** whether a backup can take a coordinator over now, or once it has room: what retry.ts asks before it waits out an error
   *  that passes by itself only once (the tasks' is engine.ts canHandOver) */
  private coordinatorCanHandOver(key: string) {
    const { chosen } = this.coordinatorBackup(key)
    return !!chosen && canTakeOver(chosen)
  }

  /**
   * A coordinator that can't go on (retry.ts): the next backup of its chain takes the chat over, each once (Settings'
   * coordinator.fallback on the coordinators' backup model and effort — coordinator.fallbackModel and
   * coordinator.fallbackEffort, or the tasks' backup.model and backup.effort while those are at default — then the 2nd to
   * the 5th): the same CLI again, resuming its session, or another CLI, which is a takeover of the conversation and says
   * so. Its tasks go on as they are. Past the last one, or with none, it waits for you: a card in the space and an alert.
   */
  private async coordinatorCantGoOn(key: string, r: Retry) {
    const rec = this.agents.record(key)
    const from = rec?.kind
    const took = this.agents.tookOver(key)
    const { chain, later, candidates, free, chosen, gone } = this.coordinatorBackup(key)
    const backups = chain.flatMap((p) => (p.to ? [p.to] : []))
    // every backup it may take is full or out: it waits for one with room, never past a cap or onto a provider that is out,
    // and takes it over once one has room (coordinatorsWaiting); the way back may take it to its primary first
    if (rec && chosen && 'wait' in chosen) {
      const shown = waitWords(chosen.wait, { words: (x) => chainWords(x.h), shown: (s) => this.places.shownName(s) })
      this.waitForRoom(key, { kind: 'takeover', at: Date.now(), on: keyOf(rec.kind, rec.model), r })
      this.coordinatorStuck(key, r, backups)
      return this.cutOff(key, r, `its backup waits for room: ${shown}; it takes over once one has room`)
    }
    const plan: Partial<BackupPlan> = chosen && 'harness' in chosen ? chosen.harness.plan : (later.find((p) => !p.to) ?? {})
    if (plan.to && from && rec) {
      const why = r.reason.charAt(0).toLowerCase() + r.reason.slice(1)
      // the coordinators' Model and Effort, or else the model and effort it ran on: a model the backup's CLI lacks is dropped
      const on: Harness = backupHarness(plan.to, { kind: rec.kind, model: rec.model, effort: rec.effort })
      // the same mark as before it, with its place in the chain
      const prior = took
      this.agents.markTookOver(key, { from, to: plan.to.kind, why, at: Date.now(), step: plan.n, ...(r.blocked ? { blocked: true } : {}) })
      // on its way from here: a restart of Shepherdr before the backup is up takes it again (resumeHandovers)
      this.agents.markHandover(key, { r, ...(prior ? { prior } : {}), at: Date.now() })
      // the model it leaves, as it ran before the backup's start writes its own record over it
      const left: Harness = { kind: rec.kind, model: rec.model, effort: rec.effort }
      try {
        await this.restartCoordinator(key, on, why)
        this.agents.markHandover(key, undefined)
        // an error that passes by itself is no outage yet: the model it left is held out for a while (return.ts Returns.hold)
        // and the watch takes the takeover in once that is over (adopt). A lasting one: the primary it ran out of is what
        // the watch asks about later (return.ts), and only while it ran what Settings name. A note that can't be written
        // must never undo the takeover that just went in
        const space = this.spaceKey(key) ?? ''
        const primary = this.settings.harness('coordinator', space || undefined)
        if (r.holdUntil) this.holdModel(left, r.holdUntil)
        else if (r.lasting && sameHarness(left, primary))
          try {
            this.returns.note({ role: 'coordinator', space, primary, to: on, why, at: Date.now() }, { resetAt: this.resetOfTakeover(why, primary) })
          } catch (e) {
            console.error(`shepherdr: couldn't keep that ${key} runs on a backup: ${(e as Error).message}`)
          }
        return
      } catch (e) {
        // it didn't start: the human hears why, and a later hand-over may try again
        this.agents.markTookOver(key, prior)
        this.agents.markHandover(key, undefined)
        this.coordinatorStuck(key, r, backups)
        return this.cutOff(key, r, `its backup, ${CLI_NAME[plan.to.kind] ?? plan.to.kind}, couldn't start: ${(e as Error).message}`)
      }
    }
    const also = took
      ? `its backup agent (${CLI_NAME[took.to] ?? took.to}) already went in once${chain.length > 1 ? ', the last of its backups' : ''}`
      : candidates.length && !free.length
        ? `no backup agent took over: every backup is ${gone.length === candidates.length ? 'not on the available models list' : gone.length ? 'blocked (0 allowed, or not on the available models list)' : 'blocked (0 allowed)'}`
        : plan.why
          ? `no backup agent took over: ${plan.why}`
          : undefined
    this.coordinatorStuck(key, r, backups)
    this.cutOff(key, r, also)
  }

  /**
   * The backups a coordinator cut off now may take, and the one it would: the backups after the one it is on (all of them
   * while none took over, and a start the caps put on one counts as a takeover), each once until you restart it yourself, so
   * a chain that keeps failing waits for the human, never a loop; of those, the ones not blocked (0 allowed: never started);
   * and the first of them with room under the caps and not out (choose.ts), or the wait when none has (none chosen while it
   * has no agent, or no backup is left)
   */
  private coordinatorBackup(key: string) {
    const rec = this.agents.record(key)
    const chain = rec ? this.engine.backupsFor('coordinator', this.spaceKey(key)) : []
    const took = this.agents.tookOver(key)
    const at = Math.max(took ? (took.step ?? 1) : 0, this.capStarts.get(key)?.step ?? 0)
    const later = chain.filter((p) => p.n > at)
    const candidates = later.filter((p) => p.to)
    const sp = this.spaceKey(key) ?? ''
    const onBackup = (p: BackupPlan) => backupHarness(p.to!, { kind: rec?.kind ?? '', model: rec?.model, effort: rec?.effort })
    const free = candidates.filter((p) => !this.engine.blockedKey(sp, keyOf(onBackup(p).kind, onBackup(p).model)))
    const chosen = rec && free.length ? this.engine.decide(sp, this.engine.chainOptions(free.map((p) => ({ plan: p, h: onBackup(p) }))), key) : undefined
    // the ones off the available models list, for the words of a chain that has no backup left to take
    const gone = candidates.filter((p) => excludedKey(keyOf(onBackup(p).kind, onBackup(p).model)))
    return { chain, later, candidates, free, chosen, gone }
  }

  /**
   * After a start: a coordinator's takeover that a restart of Shepherdr cut short (its handover still kept: the backup never
   * came up) is taken again from where it stood before it, for the same cut-off, as tasks' are (engine.ts resumeTakeovers)
   */
  resumeHandovers() {
    for (const [key, rec] of Object.entries(this.agents.records)) {
      const h = rec.handover
      if (!h || key.includes('/')) continue
      this.agents.markTookOver(key, h.prior)
      this.agents.markHandover(key, undefined)
      if (this.places.coordinator(key)) void this.coordinatorCantGoOn(key, h.r as Retry).catch(() => undefined)
    }
  }

  /** a coordinator cut off for good waits for the human: started again once its provider answers (return.ts) */
  private coordinatorStuck(key: string, r: Retry, backups: Harness[]) {
    const rec = this.agents.record(key)
    if (!r.lasting || !rec) return
    this.noteStuck('coordinator', this.spaceKey(key) ?? '', { kind: rec.kind, model: rec.model, effort: rec.effort }, r.reason.charAt(0).toLowerCase() + r.reason.slice(1), backups, key)
  }

  /**
   * An agent of that role cut off for good, on `ran`, that waits for the human: its outage is kept (or, open already, it
   * counts one more cut-off), so the watch asks its primary and starts it again once that one answers (return.ts). Only
   * an agent on what Settings name for its role, or on one of its backups: one on a harness of its own is not the
   * primary's to bring back. A note that can't be written never changes what happens to the agent.
   */
  private noteStuck(role: 'task' | 'coordinator', space: string, ran: Harness, why: string, backups: Harness[], key: string, level?: RaisedLevel) {
    try {
      const primary = this.settings.harness(role, space || undefined, level)
      if (!sameHarness(ran, primary) && !backups.some((b) => sameHarness(ran, b))) return
      // its last backup was cut off too, or there is none: every model of that role ran out here
      const allOut = noneLeft(ran, primary, backups)
      const o = this.returns.get(role, space, level)
      // an open outage is the cut-off's own only while it is still about the model Settings name now: a primary that
      // changed under it is a new count on the one that ran, and the stale one is left to reconcileReturns
      if (o && !o.back && sameModel(o.primary, primary)) {
        if (!sameHarness(o.primary, primary)) this.returns.retarget(role, space, primary, level)
        // a cut-off on the backup says nothing of the primary: only one on the primary puts its answer off
        this.returns.cut(role, space, Date.now(), {
          key,
          allOut,
          onPrimary: sameHarness(ran, primary),
          resetAt: sameHarness(ran, primary) ? this.resetOfTakeover(why, primary) : undefined,
          ...(level ? { level } : {}),
        })
      }
      // a cut-off on the new primary starts a fresh outage for it: the stale one is forgotten by reconcileReturns
      else this.returns.note({ role, space, primary, to: ran, why, at: Date.now(), ...(level ? { level } : {}) }, { key, allOut, resetAt: this.resetOfTakeover(why, primary) })
      // it shows in line at once, not as needing the human until the watch's next pass
      this.refreshGoingBack()
    } catch (e) {
      console.error(`shepherdr: couldn't keep that a ${role} of ${space || 'this machine'} waits for its provider: ${(e as Error).message}`)
    }
  }

  /** a coordinator whose agent can't go on waits for you: its space's card, and an alert; `also` says why no backup went in */
  private cutOff(key: string, r: Retry, also?: string) {
    const id = `cut:${r.cut}`
    const words = `Cut off by its provider: ${r.reason.charAt(0).toLowerCase()}${r.reason.slice(1)}.${also ? ` ${also.charAt(0).toUpperCase()}${also.slice(1)}.` : ''} Write to carry on.`
    this.chats.post(key, { id, card: { id, text: words } })
    if (this.watched.includes(key)) this.emit('chat', key)
    this.alert({ id: randomUUID(), from: 'Shepherdr', title: `${this.chatName(key)} stopped`, body: `${r.reason}. ${r.words}`.slice(0, 200), go: { place: key, focus: id }, tag: `cut:${key}` })
  }

  /* ---------- when the primary model is back ---------- */

  /**
   * Settings → Agents → When the primary is back: the model a backup took over from is asked now and then
   * whether it answers again (return.ts). Go back: each agent still on the backup starts again on what Settings name,
   * once it is idle — never mid-turn, never a paused task, never one asking you something — and the ones still busy
   * follow on later passes while the answer is fresh. Tell me: one card in each of those chats says so, with the way
   * back named, and nothing switches. A probe never runs beside work on the model it asks, one at a time, and its
   * failures only lengthen the wait: no card, no alert, nothing of its words anywhere.
   */
  async watchReturns(now = Date.now()) {
    // a pass still at it (a probe, or an agent starting again) is the only one: two would start the same agent twice
    if (this.returning) return
    this.returning = true
    try {
      await this.returnPass(now)
    } finally {
      this.returning = false
    }
  }

  /**
   * The outages this machine remembers, re-read against what Settings name now: one whose primary is no longer the
   * role's current primary is forgotten (a cut-off on the model it was written for never answered; its chats are back
   * under the new Settings' own watch, if they are cut off again), one of the same model whose effort moved is retargeted.
   * Reviewer outages are the reviewer's own (noteReviewer), and one that already answered keeps nothing.
   */
  private reconcileReturns() {
    for (const o of this.returns.list()) {
      if (o.back || o.role === 'reviewer') continue
      // a priority's outage is about the chain of its own: once that priority follows Normal again, its tasks are Normal's
      // (and read Normal's outage), so what was kept for it is no one's
      if (o.level && !this.settings.levelOwns('task', o.level, o.space || undefined)) {
        this.returns.forget(o.role, o.space, o.level)
        continue
      }
      const primary = this.settings.harness(o.role, o.space || undefined, o.level)
      if (!sameModel(o.primary, primary)) this.returns.forget(o.role, o.space, o.level)
      else if (!sameHarness(o.primary, primary)) this.returns.retarget(o.role, o.space, primary, o.level)
    }
  }

  private async returnPass(now: number) {
    this.reconcileReturns()
    this.noteReviewer(now)
    this.adoptCutOffs(now)
    /** the roles this pass already alerted for: a reviewer set Everywhere is one news, not one per space */
    const alerted = new Set<string>()
    /** what this pass has already asked a model (the answer the probe gave): a model is this machine's, so a second space
     *  or role waiting on it reads that answer instead of asking the provider again */
    const probed = new Map<string, Probe>()
    /** the spaces whose cut-off tasks still wait for a slot, found again each pass: a wait over is never kept */
    const resuming = new Set<string>()
    /** the spaces whose cut-off tasks wait for a slot of their own cap (space.maxTasks): only their new tasks wait too */
    const cappedResuming = new Set<string>()
    /** the models (or providers) whose own cap (models.maxAtOnce) holds cut-off tasks: no new task on them takes one first */
    const cappedModelsResuming = new Set<string>()
    for (const o of this.returns.list()) {
      if (o.back) continue
      // its primary was handed over from for an error that passes by itself a moment ago: held out until then, so nothing is
      // asked of it and no work on it counts as its answer before. After the hold the way back asks it as it always does
      if (this.returns.heldUntil(keyOf(o.primary.kind, o.primary.model), now)) continue
      const mode = returnMode(this.settings.get('backup.watchReturn', o.space || undefined))
      if (mode === 'off') continue
      const to = this.backTo(o)
      // nothing of this machine's is on that backup or cut off any more: there is nothing to come back to
      if (!to) {
        this.returns.over(o.role, o.space, now, o.level)
        continue
      }
      // a reviewer has nothing to move (every review asks the primary reviewer first), and a role that went back by
      // itself too often today waits for the human: both only hear
      const often = this.returns.tooOften(o, now)
      const moves = mode === 'go back' && o.role !== 'reviewer' && !often
      // the primary answered a moment ago, and nothing of that model was refused since: what is still on the backup
      // follows, without asking it again (an answer that freed a sibling space says the same here)
      const fresh = o.ok !== undefined && now - o.ok < FRESH && o.ok >= this.lastCutOf(to.primary)
      if (!fresh) {
        // an agent of this machine at work on that very model, with no cut-off of its own, and none in this outage for
        // a while: the primary answers, and nothing needs asking — for every space waiting on that model too, each once
        // its own quiet is over
        const busy = this.answersNow(to.primary)
        if (now - (o.lastCut ?? o.at) >= QUIET && busy && this.lastCutOf(to.primary) <= now) {
          // the machine's own work on the primary is its answer: the outage itself counts it, and its siblings hear it too
          this.returns.ok(o.role, o.space, now, false, o.level)
          this.answeredModel(to.primary, now, { asker: o, quiet: true })
        }
        // a turn of this machine still runs on it: a probe never asks beside work on the model it asks, and the next pass
        // asks once that work is over (or the quiet makes it the answer)
        else if (busy) continue
        else {
          // the reset the provider's own words named has come (retry.ts resetOf, kept on the outage): the primary is
          // asked now, never after a backoff that has grown to hours since it last failed, and once per reset — a probe,
          // or the answer of the machine's own work, is the reset's answer already
          const reset = o.resetAt
          const came = reset !== undefined && reset <= now && Math.max(o.probed ?? 0, o.ok ?? 0) < reset
          if (!came && (o.due ?? 0) > now) continue
          // a CLI this machine doesn't have, or one Shepherdr has no silent one-shot for, is never asked
          if (!canProbe(to.primary.kind) || !this.engine.installed(to.primary.kind)) continue
          const model = keyOf(to.primary.kind, to.primary.model)
          const askedBefore = probed.has(model)
          let probe = probed.get(model)
          if (!probe) {
            try {
              probe = await this.returns.probe(to.primary)
            } catch (e) {
              probe = { ok: false, said: (e as Error).message }
            }
            probed.set(model, probe)
            // its failure is silent for the human — no card, no alert, nothing to answer — and leaves only the log and a
            // longer wait; a sibling space waiting on that model hears the same failure from this pass, unasked
            if (!probe.ok) console.error(`shepherdr: ${to.primary.kind} doesn't answer yet: ${probe.said.slice(0, 80)}${probe.said.length > 80 ? '… (excerpt)' : ''}`)
          }
          if (!probe.ok) {
            this.returns.failed(o.role, o.space, now, o.level)
            continue
          }
          // a cut on that model while this pass was asking (one probe may take up to its timeout) is the provider refusing
          // again: its answer is older than that cut, so nothing is answered by it, in this space or another
          if (this.lastCutOf(to.primary) > now) continue
          // the one that asked counts this answer; its siblings hear of it unasked, each on its own schedule
          this.returns.ok(o.role, o.space, now, !askedBefore, o.level)
          if (!askedBefore) this.answeredModel(to.primary, now, { asker: o })
        }
      }
      if (!moves) {
        this.returns.answered(o.role, o.space, now, o.level)
        this.sayBack(o, to, !alerted.has(o.role), often)
        alerted.add(o.role)
        continue
      }
      const { moved, waiting, capped, cappedModels } = await this.goBack(o, to.primary, to.chats, now)
      // the tasks that wait for a slot go back before any new one takes a slot on this machine (startsWait)
      if (o.role === 'task' && waiting) resuming.add(o.space)
      if (o.role === 'task') for (const space of capped) cappedResuming.add(space)
      if (o.role === 'task') for (const name of cappedModels) cappedModelsResuming.add(name)
      if (!moved.length) continue
      // one alert per return: the chats that follow on later passes go back quietly, their cards only
      const first = !o.went
      this.returns.wentBack(o.role, o.space, now, o.level)
      // every chat went back: it is over (a later pass finds none left either, and says nothing)
      if (moved.length === to.chats.length) this.returns.answered(o.role, o.space, now, o.level)
      if (first && !alerted.has(o.role)) {
        alerted.add(o.role)
        const names = moved.map((k) => this.chatName(k))
        const more = waiting ? `; ${waiting} more as slots free up` : ''
        this.alert({
          id: randomUUID(),
          from: 'Shepherdr',
          title: 'Back to work on the primary model',
          body: `${harnessWords(to.primary)} answers again: ${names.join(', ')} started again on it${more}.`.slice(0, 200),
          go: { place: moved[0] },
          tag: `back:${o.role}:${o.space}:${o.at}`,
          ...(moved[0].includes('/') ? { task: true as const } : {}),
        })
      }
    }
    this.resuming = resuming
    this.resumingCapped = cappedResuming
    this.resumingModels = cappedModelsResuming
    this.refreshGoingBack()
    // a start the caps put on a backup goes back to its primary once that has room (backFromCap)
    await this.backFromCap()
    // a coordinator that waits for room starts, or takes its backup over, once one has room
    await this.coordinatorsWaiting()
    // a wait over (its models answer, or its cut-off tasks went back): the queue goes on, or waits on with its reason
    this.engine.release()
  }

  /**
   * That model answers — a probe of it, or an agent of this machine at work on it — and a model is this machine's, not a
   * space's: every open outage of that very model hears the same answer at once, whichever space or role it belongs to.
   * So a passing probe in one space unlocks the others without asking the provider again (a probe once serves them all,
   * and outNow stops holding new starts off it), each going back on its own setting and its own count of returns (never
   * one whose watch is off, and never one cut off after the answer: that is the primary refusing again, not an answer).
   * `asker` is the outage whose own probe answered: it counts the answer itself. `quiet`: the answer is only the machine's
   * work, so each outage's own QUIET must be over first — another space's clean turn says nothing of a chat that was just
   * refused.
   */
  private answeredModel(primary: Harness, at: number, also: { asker?: Outage; quiet?: boolean } = {}) {
    const model = keyOf(primary.kind, primary.model)
    // that model refused a chat again after this answer (in this space or another): it is no answer any more
    if (this.lastCutOf(primary) > at) return
    for (const o of this.returns.list()) {
      if (o === also.asker || o.back || keyOf(o.primary.kind, o.primary.model) !== model) continue
      if (returnMode(this.settings.get('backup.watchReturn', o.space || undefined)) === 'off') continue
      // cut off after the answer: that is the primary refusing again, not an answer
      if ((o.lastCut ?? o.at) > at) continue
      // an answer that only work gives is not this outage's until its own quiet is over: a chat cut a moment ago is not
      // freed by another space's clean turn
      if (also.quiet && at - (o.lastCut ?? o.at) < QUIET) continue
      this.returns.ok(o.role, o.space, at, false, o.level)
    }
  }

  /**
   * The last cut on the primary of any outage of that model, whichever role or space: a model that refused a chat a
   * moment ago is not answered by an answer older than that cut, however clean the probe or the work behind it was.
   */
  private lastCutOf(primary: Harness): number {
    const model = keyOf(primary.kind, primary.model)
    return this.returns.list().reduce((a, o) => (keyOf(o.primary.kind, o.primary.model) === model ? Math.max(a, o.lastCut ?? o.at) : a), 0)
  }

  /**
   * The chats cut off for good, or still on the backup that took them over, that no open outage covers — cut off before
   * Shepherdr kept them, or whose note was lost — are taken in, so their primary is asked like any other's, at once
   * (their cut-off is old). Each cut-off or takeover once per server run: one that can't start again is not taken in
   * again and again.
   */
  private adoptCutOffs(now: number) {
    for (const t of this.engine.tasks) {
      if (ended(t) || t.stopped || t.archived || !t.worktree) continue
      const space = this.places.space(t.project)?.name
      if (space === undefined) continue
      const level = this.chainLevelOf(t)
      this.adopt('task', space, `${t.id}/Agent`, t.tookOver, this.engine.backupHarnesses('task', space, t.set, level), now, level)
    }
    for (const { id } of this.places.shown()) {
      if (!this.places.coordinator(id)) continue
      const space = this.spaceKey(id) ?? ''
      this.adopt('coordinator', space, id, this.agents.tookOver(id), this.engine.backupHarnesses('coordinator', space || undefined), now)
    }
  }

  /** the cut-offs and takeovers taken in this run (adoptCutOffs), and the ones the way back already started again */
  private adopted = new Set<string>()

  /** one cut-off (its retry) or one takeover (its time) of a chat, as adoptCutOffs tells them apart */
  private cutMark(key: string, r?: Retry, took?: number) {
    return r ? `${key}:cut:${r.cut}` : `${key}:took:${took ?? ''}`
  }

  private adopt(role: 'task' | 'coordinator', space: string, key: string, took: { at: number; blocked?: boolean } | undefined, backups: Harness[], now: number, level?: RaisedLevel) {
    const o = this.returns.get(role, space, level)
    if (o && !o.back) return
    const rec = this.agents.record(key)
    if (!rec) return
    const ran: Harness = { kind: rec.kind, model: rec.model, effort: rec.effort }
    const primary = this.settings.harness(role, space || undefined, level)
    // the primary was handed over from for an error that passes by itself a moment ago: it is held out by its model alone
    // until then (outNow), and taken in after that, so an outage does not hold its provider's other models off meanwhile
    if (this.returns.heldUntil(keyOf(primary.kind, primary.model), now)) return
    const r = this.retries.get(key)
    const onBackup = backups.some((b) => !sameHarness(b, primary) && sameHarness(ran, b))
    const cut = !!r?.over && !!r.lasting && (sameHarness(ran, primary) || onBackup)
    // still on a backup that took it over (the backup may work: it goes back once the primary answers). That covers
    // an error that passed its five tries too: no note of its own, so only this adoption brings it back. A one-response
    // filter refusal is not an outage though: its chat stays on the backup and its provider stays free for new starts.
    const away = !!took && onBackup && !took.blocked
    if (!cut && !away) return
    const seen = this.cutMark(key, cut ? r : undefined, cut ? undefined : took?.at)
    if (this.adopted.has(seen)) return
    this.adopted.add(seen)
    // its last backup was cut off too, or there is none: every model of that role ran out here
    const allOut = cut && noneLeft(ran, primary, backups)
    const why = r?.reason ? r.reason.charAt(0).toLowerCase() + r.reason.slice(1) : 'its backup took it over'
    // noted as old as it is: its first question due now (past its first wait and its random fifth), no quiet to wait for
    this.returns.note({ role, space, primary, to: ran, why, at: now - 2 * FIRST_WAIT, ...(level ? { level } : {}) }, { key, allOut, resetAt: this.resetOfTakeover(why, primary, now) })
  }

  /** the task chats the way back takes again, and what each waits for: a free slot (its primary answers) or its model */
  private goingBack = new Map<string, 'slot' | 'model'>()

  /**
   * Which cut-off tasks the way back will take again, while it goes back by itself: the ones cut off for good (on the
   * backup, or on the primary itself), not paused and asking nothing of their own. They show as queued (engine.ts
   * statusOf) instead of needing the human; one at work on its backup shows as it is. Told me or off, the human is the
   * way back and they still need them.
   */
  private refreshGoingBack() {
    try {
      const next = new Map<string, 'slot' | 'model'>()
      for (const o of this.returns.list()) {
        if (o.back || o.role !== 'task' || this.returns.tooOften(o) || returnMode(this.settings.get('backup.watchReturn', o.space || undefined)) !== 'go back') continue
        for (const c of this.backTo(o)?.chats ?? []) {
          const t = c.task ? this.engine.task(c.task) : undefined
          // a pause, or a question of its own, is the human's: it shows as it is
          if (!t || t.paused || this.chats.openQuestion(c.key) || this.chats.openCard(c.key) || this.chats.startMenuUp(c.key)) continue
          // only one its provider cut off for good: one that works on its backup (or is done there) is no wait
          const r = this.retries.get(c.key)
          if (!r?.over || !r.lasting) continue
          next.set(c.key, o.ok ? 'slot' : 'model')
        }
      }
      const changed = next.size !== this.goingBack.size || [...next].some(([k, v]) => this.goingBack.get(k) !== v)
      this.goingBack = next
      if (changed) this.emit('snapshot')
    } catch (e) {
      console.error(`shepherdr: couldn't tell which tasks go back to work: ${(e as Error).message}`)
    }
  }

  /** the spaces whose cut-off tasks still wait for a slot to go back to work: a slot is this machine's, so no new task
   *  of any space takes one before them */
  private resuming = new Set<string>()
  /** the spaces whose cut-off tasks wait for a slot of their own cap: no new task of those spaces takes one before them */
  private resumingCapped = new Set<string>()
  /** the models and providers whose cap (models.maxAtOnce) holds cut-off tasks that wait to go back to work */
  private resumingModels = new Set<string>()

  /**
   * Each chat still on a backup, or cut off for good, whose agent is idle now starts again on its primary, which answers
   * again: the ones at work, asking you something or paused wait for a later pass, and a task takes a free slot as a new
   * one would (Settings → the machine's limit), the rest following as slots free up. Each chat once per outage: one
   * that can't start again (or goes on failing) is the human's. The keys that went back, and how many wait for a slot.
   */
  private async goBack(o: Outage, primary: Harness, chats: { key: string; task?: string; stuck?: boolean }[], now = Date.now()) {
    const moved: string[] = []
    const tried: string[] = []
    // as many as there's room for, and one at a time where starts are spaced out (machine.startEvery)
    let slots = Math.min(this.engine.freeSlots(), this.engine.startsNow(now))
    let waiting = 0
    // the spaces whose own cap (space.maxTasks) is full for their cut-off tasks, and how many more of each may start
    const capped = new Set<string>()
    const spaceLeft = new Map<string, number>()
    // and the caps of the model they go back to (models.maxAtOnce): the models whose cap is full, and the runs this pass made
    const cappedModels = new Set<string>()
    const extraRuns: Run[] = []
    for (const c of chats) {
      const st = this.agents.status(c.key)
      // between turns, with nothing of its own still running: what a restart would cut short waits. One whose pane is
      // gone has nothing to cut short (its start had failed, or herdr closed it): it starts again too, while herdr answers
      if ((st !== 'idle' && st !== 'done' && !(st === 'gone' && this.agents.reachable)) || this.agents.background(c.key)) continue
      // a try of its own still due, or what it asks you (a question, a plan or a choice, a start stopped on a screen of
      // its own): yours to answer on the agent that asked
      const r = this.retries.get(c.key)
      if ((r && !r.over) || this.chats.openQuestion(c.key) || this.chats.openCard(c.key) || this.chats.startMenuUp(c.key)) continue
      let cap: { space: string; left: number } | undefined
      let back: Run | undefined
      if (c.task) {
        const t = this.engine.task(c.task)
        // a pause is yours to end (a restart would end it)
        if (!t || t.paused) continue
        if (slots <= 0) {
          waiting++
          continue
        }
        // and its space's own cap (space.maxTasks) too: a task of a space at its cap waits for a slot of that space
        const sc = this.engine.spaceCap(t)
        if (sc) {
          cap = { space: sc.space, left: spaceLeft.get(sc.space) ?? sc.max - sc.working }
          if (cap.left <= 0) {
            capped.add(sc.space)
            continue
          }
        }
        // the caps of the model it goes back to (models.maxAtOnce, choose.ts): a full one waits for a slot of its own, as a
        // space does, and the runs this pass started count against it
        const space = this.places.space(t.project)?.name ?? ''
        // the primary's own outage is the one this pass is taking back: its answer is in, so only the caps count here
        const to = this.engine.decide(
          space,
          [{ harness: primary, key: keyOf(primary.kind, primary.model), ...this.engine.allowed(t, primary) }],
          t.id,
          extraRuns,
          undefined,
          'strict',
          this.engine.levelOf(t),
        )
        if ('wait' in to) {
          // a blocked primary (0 allowed) takes nothing back, and it is not a cap that a start waits on (startsWait)
          for (const b of to.wait) if (b.why === 'full') cappedModels.add(b.name)
          continue
        }
        back = { key: keyOf(primary.kind, primary.model), space, role: 'task', id: t.id }
      } else if (this.engine.capHold(this.spaceKey(c.key) ?? '', keyOf(primary.kind, primary.model), c.key, 'strict')) {
        // a coordinator goes back only while its primary has room and is not blocked: else it waits for a later pass, as a
        // task does (never tried, so never given up for that)
        continue
      }
      tried.push(c.key)
      // started again by the way back: never taken in again for the same cut-off or takeover
      const took = c.task ? this.engine.task(c.task)?.tookOver?.at : this.agents.tookOver(c.key)?.at
      if (r) this.adopted.add(this.cutMark(c.key, r))
      if (took) this.adopted.add(this.cutMark(c.key, undefined, took))
      try {
        // back from its backup, or again on the very model that cut it off: its provider answers again either way
        await this.restart(c.key, {}, false, c.stuck ? 'again' : 'backup')
        moved.push(c.key)
        if (c.task) {
          slots--
          this.engine.noteStart(now)
          if (cap) spaceLeft.set(cap.space, cap.left - 1)
          if (back) extraRuns.push(back)
        }
      } catch (e) {
        console.error(`shepherdr: couldn't start ${c.key} again on its primary model: ${(e as Error).message}`)
      }
    }
    this.returns.moved(o.role, o.space, tried, o.level)
    return { moved, waiting, capped, cappedModels }
  }

  /** an agent of this machine works on that model now (whatever its effort), and nothing cut it off: it answers */
  private answersNow(h: Harness) {
    const model = { kind: h.kind, model: h.model }
    return Object.keys(this.agents.records).some((k) => {
      const r = this.agents.record(k)
      return !!r && this.agents.status(k) === 'working' && !this.retries.get(k) && sameHarness({ kind: r.kind, model: r.model }, model)
    })
  }

  /** why a task waits before it starts (engine.ts room): this machine's cut-off tasks go back to work first (a slot is
   *  the machine's, whichever space), or every model of its space ran out and a start would only be cut off too, until
   *  the primary answers again */
  private startsWait(t: TaskRec): 'models' | 'resume' | undefined {
    if (this.resuming.size) return 'resume'
    const space = this.places.space(t.project)?.name
    if (space === undefined) return undefined
    if (this.resumingCapped.has(space)) return 'resume'
    // a model or provider whose cap (models.maxAtOnce) holds cut-off tasks: its new tasks wait for them too
    const key = this.engine.modelOfTask(t).toLowerCase()
    if (this.resumingModels.has(key) || this.resumingModels.has(providerOfKey(key))) return 'resume'
    // the outage of the chain this task reads: its priority's where that has one of its own, else Normal's
    const level = this.chainLevelOf(t)
    const o = this.returns.get('task', space, level)
    if (!o || o.back || returnMode(this.settings.get('backup.watchReturn', space)) === 'off') return undefined
    // an outage kept before its primary changed is no longer the model it remembers: it says nothing of this task
    if (!sameModel(o.primary, this.settings.harness('task', space, level))) return undefined
    return o.allOut && !o.ok ? 'models' : undefined
  }

  /**
   * A backup reviewer set to another harness is the one thing Shepherdr knows of a reviewer whose primary can't run (it
   * never starts a reviewer itself, so it never sees one fail): while one is set, the primary reviewer is asked whether
   * it answers again, so the human can go back. Nothing once it is dropped or set to the same harness.
   */
  private noteReviewer(now = Date.now()) {
    for (const p of this.places.spaces) {
      const primary = this.settings.harness('reviewer', p.name)
      const backup = this.settings.reviewerBackup(p.name)
      // nothing while the human set the watch to go back or off: going back, a reviewer has nothing to move (every
      // review asks the primary reviewer first), so only tell me asks about it
      const worth =
        returnMode(this.settings.get('backup.watchReturn', p.name)) === 'tell me' && !!backup && this.settings.ways(p.name).review && !sameHarness(primary, backup) && canProbe(primary.kind)
      const had = this.returns.get('reviewer', p.name)
      if (!worth) {
        if (had) this.returns.forget('reviewer', p.name)
        continue
      }
      // another backup reviewer than the one it was told about: a new record, so a later recovery is a card of its own
      // (one already told about, set the same way, stays quiet). The primary set differently since is only what it will
      // be asked about now: a primary changed by hand never failed, so it is no card on its own
      if (had && !sameHarness(had.to, backup!)) this.returns.forget('reviewer', p.name)
      if (!this.returns.get('reviewer', p.name)) this.returns.note({ role: 'reviewer', space: p.name, primary, to: backup, why: 'a backup reviewer is set', at: now })
      else this.returns.retarget('reviewer', p.name, primary)
    }
  }

  /**
   * What a role's outage comes back to now: the primary Settings name, and the chats to start again on it — the ones
   * still on the backup (what took over, or the backup Settings name), and the ones cut off for good on the primary
   * itself (stuck: no backup, one that couldn't go in, or taken back already): a task's per task, a coordinator's own, a
   * space's for a reviewer, which has no chat of its own. Never one this outage started again already, and nothing once
   * none is left.
   */
  private backTo(o: Outage): { primary: Harness; chats: { key: string; task?: string; stuck?: boolean }[] } | undefined {
    const primary = this.settings.harness(o.role, o.space || undefined, o.level)
    // its agents ran on a backup (else it had none: only the ones cut off come back)
    const away = !sameHarness(primary, o.to)
    const backups = o.role === 'reviewer' ? [] : this.engine.backupHarnesses(o.role, o.space || undefined, undefined, o.level)
    const on = (key: string) => {
      const r = this.agents.record(key)
      return r ? ({ kind: r.kind, model: r.model, effort: r.effort } as Harness) : undefined
    }
    const pick = (key: string): { stuck?: boolean } | undefined => {
      if (o.moved?.includes(key)) return undefined
      const h = on(key)
      if (!h) return undefined
      // still on what took over (or on one of the backups Settings name): one that went back asks nothing
      if ((away && sameHarness(h, o.to)) || backups.some((b) => !sameHarness(b, primary) && sameHarness(h, b))) return {}
      // cut off for good on the primary: it waits, on the model that answers again
      const r = this.retries.get(key)
      return r?.over && r.lasting && sameHarness(h, primary) ? { stuck: true } : undefined
    }
    const chats: { key: string; task?: string; stuck?: boolean }[] = []
    if (o.role === 'task') {
      for (const t of this.engine.tasks) {
        if ((this.places.space(t.project)?.name ?? '') !== o.space || ended(t) || t.stopped || t.archived) continue
        // only the tasks that read this outage's chain: a priority's own, or Normal's (a priority that follows Normal included)
        if (this.chainLevelOf(t) !== o.level) continue
        const p = pick(`${t.id}/Agent`)
        if (p) chats.push({ key: `${t.id}/Agent`, task: t.id, ...p })
      }
    } else {
      const id = o.space === '~' ? placeId.home() : placeId.space(o.space)
      if (o.role === 'coordinator') {
        const p = pick(id)
        if (p) chats.push({ key: id, ...p })
      } else if (away && this.places.coordinator(id)) chats.push({ key: id })
    }
    return chats.length ? { primary, chats } : undefined
  }

  /** its primary answered: one card in each chat still on the backup, and an alert; the card names the way back. often:
   *  it went back by itself as often as it may today, so this time it is the human's */
  private sayBack(o: Outage, to: { primary: Harness; chats: { key: string; task?: string; stuck?: boolean }[] }, alert = true, often = false) {
    const id = `back:${o.role}:${o.space}:${o.at}`
    // the name the space shows ('~' is a home space), which is what the restart command takes too
    const shown = this.places.nameOf(o.space === '~' ? placeId.home() : placeId.space(o.space)) ?? o.space
    const words = (c: { task?: string; stuck?: boolean }) => backCard({ role: o.role, primary: to.primary, to: o.to, task: c.task, space: shown, often, stuck: c.stuck })
    for (const c of to.chats) {
      const text = words(c)
      this.chats.post(c.key, { id, card: { id, text } })
      if (this.watched.includes(c.key)) this.emit('chat', c.key)
    }
    const first = to.chats[0]
    if (!alert) return
    this.alert({
      id: randomUUID(),
      from: 'Shepherdr',
      title: 'The primary model answers again',
      body: words(first).slice(0, 200),
      go: { place: first.key, focus: id },
      tag: `back:${o.role}:${o.space}:${o.at}`,
      ...(first.task ? { task: true as const } : {}),
    })
  }

  /** news for coordinators: they act on it when the human asked them to, and on Autopilot on their own. News the human
   *  sees as a card in the space's chat gets its coordinator's short reply after it, so a card never ends the chat. The
   *  space's own coordinator hears it, and its machine's home space's while that one is on Autopilot. The main
   *  machine's home space keeps every machine's overview and picks what buzzes: it hears each space's news in one line
   *  (overview()), another machine's over its worker's link */
  private news(project: string, text: string, kind: 'added' | 'ready' | 'need' | 'done' | 'red' | 'stalled', about?: { task: string; event: string }, card?: Omit<UpdateCard, 'id'>) {
    const projName = this.places.nameOf(project) ?? project
    if (card) {
      const id = `card:${about?.event ?? kind}:${Date.now()}`
      this.chats.post(project, { id, card: { id, ...card } })
      if (this.watched.includes(project)) this.emit('chat', project)
    }
    // its task's card went up just before (a status's news follows its card at once); a second word on it has none
    const seen = !!card || (!!about?.task && this.carded === about.task)
    this.carded = undefined
    const home = placeId.home()
    const main = this.roleOf(home) === 'main'
    for (const id of project === home ? [home] : [project, home]) {
      const mode = this.places.mode(id)
      if (mode === 'regular' && kind === 'added') continue
      if (id === home && id !== project) {
        if (main) {
          // its event rules looked at in overview()
          this.overview(projName, { place: project, line: text, kind, about })
          continue
        }
        // the space's own coordinator is awake for it: another machine's home space, off Autopilot, would only say the same again
        if (mode === 'regular') continue
      }
      const prefix = id === project ? '' : `${projName}: `
      if (!this.wakes(id, this.happened(kind, project, text, about?.task), `${prefix}${text}`)) continue
      const act = mode === 'regular' ? ' Act on it if the human asked you to handle such things.' : ' Act on it by your Autopilot rules.'
      const tail =
        id === project && seen
          ? `${act} A card in this chat already shows the human the news${kind === 'need' ? ', and lets them answer the task right there (you hear when they do)' : ''}: ${REPLY_AFTER_CARD}`
          : kind === 'done'
            ? ' A card in the space’s chat already tells the human. Check for a next step (a task waiting for it, a failure, a question); if there is none, reply with only <no-reply>reason</no-reply>.'
            : mode === 'regular'
              ? ' Act on it if the human asked you to handle such things; otherwise tell the human what matters in a line or two. Nothing matters: reply with only <no-reply>reason</no-reply>.'
              : ' Act on it by your Autopilot rules. Nothing worth saying: reply with only <no-reply>reason</no-reply>.'
      this.agents.send(id, hidden(`${prefix}${text}.${tail}`, 'news', about), { ensure: this.starter(id) }).catch(() => undefined)
    }
    const requester = about?.task ? this.engine.task(about.task)?.requester : undefined
    // Owner and home already heard above. The main home already receives the overview over the worker link.
    const mainHome = requester && !BOX ? placeId.home() : undefined
    if (requester && requester !== project && requester !== mainHome && !(requester === home && this.places.mode(home) === 'autopilot')) {
      this.requestedNews.post({ to: requester, from: project, text, task: about!.task, event: about!.event })
      void this.drainRequestedNews()
    }
    // for the main machine's home space, when this is another machine's worker: its link carries it there (app.ts; the
    // main machine has no link, and hears its own above)
    this.emit('news', { place: project, line: text, kind, about })
    // one event each: a task that went wrong is failed, not needs-you too
    this.fireTaskAutomations(this.happened(kind, project, text, about?.task), project, about?.task)
  }

  private async drainRequestedNews() {
    if (this.drainingNews) return
    this.drainingNews = true
    try {
      await this.requestedNews.drain(
        (chat) => chat.startsWith(`p:${HOST}:`),
        async (n) => {
          // Removed spaces and invented identities must not start a coordinator or receive task details.
          if (!this.places.find(n.to) || !this.agents.record(n.to) || this.agents.record(n.to)?.finished) return
          // Main home receives this event through the existing overview route.
          if (n.to === placeId.home() && !BOX) return
          const kind = ({ added: 'added', ready: 'ready', 'needs-you': 'need', merged: 'done', closed: 'done', stalled: 'stalled' } as const)[n.event as 'ready'] ?? 'need'
          if (!this.wakes(n.to, this.happened(kind, n.from, n.text, n.task), `${n.from}: ${n.text}`)) return
          const words = `${n.from}: ${n.text}. You requested this task. Its owning coordinator still handles it. Act only within the human's request; otherwise reply with only <no-reply>reason</no-reply>.`
          await this.agents.send(n.to, hidden(words, 'news', { task: n.task, event: n.event }), { cid: `requested-news:${n.id}`, ensure: this.starter(n.to) })
        },
      )
    } catch {
      /* keep it on disk until herdr/the coordinator can receive it */
    } finally {
      this.drainingNews = false
    }
  }

  /** news for the main machine's home space from another space, on any machine: its first line only, since that
   *  space's own coordinator has the whole of it and acts on it; this one keeps the overview and picks what buzzes */
  private overview(from: string, n: Overview) {
    const home = placeId.home()
    if (n.kind === 'added' && this.places.mode(home) === 'regular') return
    const line = clip(n.line.split('\n')[0].replace(/\.$/, ''), OVERVIEW_MAX)
    if (!this.wakes(home, n.kind === 'health' ? { event: 'health' } : this.happened(n.kind, n.place, n.line, (n.about as { task?: string } | undefined)?.task), `${from}: ${line}`)) return
    const tail =
      ' Its own coordinator has the whole of it. If it can’t wait, alert the human with shepherdr alert (--task <id> when it is about a task) and say why; otherwise reply with only <no-reply>reason</no-reply>.'
    this.agents.send(home, hidden(`${from}: ${line}.${tail}`, n.kind === 'health' ? 'health' : 'news', n.about), { ensure: this.starter(home) }).catch(() => undefined)
  }

  /** another machine's news, from its worker: its space by the name the human sees, or the machine for its health */
  private peerNews(machine: string, n: Overview) {
    if (this.roleOf(placeId.home()) !== 'main') return
    this.overview(n.kind === 'health' ? `Machine ${machine}` : `${machine} · ${this.chatName(n.place)}`, n)
  }

  /* ---------- heartbeat ---------- */

  /** a space's folder key: its name as added, or a home space's ~ */
  private spaceKey(id: string) {
    return id === placeId.home() ? '~' : this.places.space(id)?.name
  }

  /** the level a space's own defaults are set at */
  private levelOf(id: string): Level {
    const key = this.spaceKey(id)
    return key ? { space: key } : 'machine'
  }

  /** what a space's coordinator does: its space's work; a home space's also its machine's; the main machine's home
   *  space's also every machine's overview */
  private roleOf(id: string): 'space' | 'home' | 'main' {
    if (id !== placeId.home()) return 'space'
    return BOX ? 'home' : 'main'
  }

  /** is a coordinator free for its heartbeat: its turn over (or not started), nothing it runs in the background, and
   *  nothing waiting to go in */
  private idle(id: string) {
    const st = this.agents.status(id)
    return (st === 'idle' || st === 'done' || st === 'gone') && !this.agents.background(id) && !this.agents.waiting(id).length
  }

  /** each coordinator on Autopilot that runs here gets its heartbeat once one is due and it is idle (heartbeat.ts), and
   *  the wake a Run now tap waits for goes as soon as it is idle too */
  heartbeat(now = Date.now()) {
    if (!has('autopilot') || !this.agents.reachable) return
    this.wakeQueue.prune(now)
    for (const p of this.placeList()) {
      if (this.peers?.owner(p.id)) continue
      const free = this.idle(p.id)
      // its turn was over: a wake that waited for it is sent, and one that ran is done holding the place
      this.wakeQueue.observe(p.id, !free, now)
      if (p.mode !== 'autopilot') continue
      if (this.wakeQueue.state(p.id) === 'queued') {
        if (free) this.sendWake(p.id, now)
        continue
      }
      const h = this.settings.heartbeat(this.levelOf(p.id))
      if (!free || !this.heartbeats.due(p.id, h.time, h.zone, now)) continue
      if (this.roleOf(p.id) === 'space' && this.heartbeatSkip(p.id, now)) continue
      const text = this.heartbeats.beat(p.id, this.roleOf(p.id), now)
      if (text) this.agents.send(p.id, hidden(text, 'heartbeat'), { ensure: this.starter(p.id), idle: true }).catch(() => undefined)
    }
  }

  /** a scheduled heartbeat with nothing to act on, skipped whole: no coordinator turn (a model call and a CLI start), one
   *  quiet line instead, so a quiet night is never taken for a broken heartbeat. Space coordinators only: a home space
   *  keeps its machine watch, and a checklist with (wake me anyway) in it is woken every time. Run now never skips, and
   *  neither does a heartbeat with an empty checklist, which is stopped (beat) and leaves nothing to say. */
  private heartbeatSkip(id: string, now = Date.now()): boolean {
    const list = this.heartbeats.read(id, 'space')
    if (!list.trim() || wakesAnyway(list)) return false
    if (this.heartbeatWork(id, now).length) return false
    this.heartbeats.pass(id, now)
    this.chats.post(id, { id: `skip:${now}`, pilot: SKIPPED_LINE })
    if (this.watched.includes(id)) this.emit('chat', id)
    return true
  }

  /**
   * What, right now, gives a place's own coordinator something to act on: news waiting for its heartbeat, a task of its
   * space waiting to start or held, one needing the human (a question, a start that went wrong), one Ready whose brief
   * says it merges itself and hasn't, its own start that went wrong, or this machine past one of its alert limits.
   * Read from what is already in memory: the 30 s tick asks it, so it starts nothing and reads no file.
   */
  private heartbeatWork(id: string, now = Date.now()): string[] {
    const out: string[] = []
    if (this.heartbeats.held(id).length) out.push('news waiting')
    if (this.engine.startFailedAt(id)) out.push('a start of its own that went wrong')
    const space = this.places.space(id)
    for (const t of this.engine.tasks) {
      if (t.archived || t.project !== id) continue
      const st = this.engine.statusOf(t)
      if (st === 'need') out.push(`${t.id} needs you`)
      else if (st === 'queued') out.push(`${t.id} waits to start`)
      else if (st === 'ready' && now - (t.reportedAt ?? t.updated) > SELF_MERGE_PATIENCE && this.settings.ways(space?.name, t.set).merge === 'on its own') out.push(`${t.id} waits to merge itself`)
    }
    const s = this.health.last
    if (has('health') && s) {
      // the machine's own numbers only: herdr's alert is not a limit here, since without herdr nothing wakes at all
      const over = levels(s, true, this.settings.machine())
      for (const kind of Object.keys(over) as Kind[]) if (over[kind].over) out.push(`the machine's ${kind}`)
    }
    return out
  }

  /** Autopilot's Run now (Settings → Autopilot, the chat's pill, shepherdr heartbeat run): one heartbeat to a place's
   *  coordinator now, or as soon as its turn is over. One at a time: a second ask while one waits or runs is refused,
   *  and never one for another machine's place */
  wake(place: string): { name: string; queued: boolean } {
    const p = this.placeList().find((x) => x.id === place || x.name === place)
    if (!p) throw new Error('No such space: name one of its places.')
    if (!has('autopilot')) throw new Error('Autopilot is not in the plugin list.')
    const problem = wakeProblem({
      name: p.name,
      autopilot: p.mode === 'autopilot',
      elsewhere: !!this.peers?.owner(p.id),
      reachable: this.agents.reachable,
      state: this.wakeQueue.state(p.id),
      checklist: this.heartbeats.read(p.id, this.roleOf(p.id)),
      held: this.heartbeats.held(p.id).length,
    })
    if (problem) throw new Error(problem)
    if (!this.wakeQueue.ask(p.id)) throw new Error(`${p.name}'s coordinator is already waking: one wake at a time.`)
    const queued = !this.idle(p.id)
    if (!queued) this.sendWake(p.id)
    this.emit('snapshot')
    return { name: p.name, queued }
  }

  /** the one wake: its heartbeat prompt, as Run now brought it, which the chat shows as one quiet line */
  private sendWake(place: string, now = Date.now()) {
    const text = this.heartbeats.beat(place, this.roleOf(place), now)
    // its checklist may have emptied while the tap waited: the tap keeps waiting, instead of going in silence
    if (!text || !this.wakeQueue.take(place, now)) return
    this.agents.send(place, hidden(text, 'heartbeat', { reason: 'run now' }), { ensure: this.starter(place), idle: true }).catch(() => this.wakeQueue.forget(place))
    this.emit('snapshot')
  }

  /** what Run now is doing for a place, for the screens: nothing where it isn't one of this machine's on Autopilot */
  private runNow(id: string): Place['runNow'] {
    if (!has('autopilot') || !this.agents.reachable || this.peers?.owner(id) || this.places.mode(id) !== 'autopilot') return undefined
    return this.wakeQueue.state(id) ?? 'ready'
  }

  /** does news wake this coordinator at once: always off Autopilot; on it, when its heartbeat's event rules name it.
   *  News they don't name waits for its next heartbeat */
  private wakes(id: string, h: Happened, line: string) {
    if (this.places.mode(id) !== 'autopilot') return true
    if (matches(this.settings.heartbeat(this.levelOf(id)).on, h)) return true
    this.heartbeats.hold(id, line)
    return false
  }

  /** what a piece of news is, to match against event rules: its event, and its space and task */
  private happened(kind: string, project: string, text: string, task?: string): Happened {
    const t = task ? this.engine.task(task) : undefined
    const event: TriggerEvent = kind === 'need' ? (/needs you: Went wrong/.test(text) ? 'failed' : 'needs-you') : kind === 'done' ? 'merged' : kind === 'red' ? 'main-red' : (kind as TriggerEvent)
    return { event, space: this.places.space(project)?.name ?? this.places.nameOf(project) ?? undefined, branch: t?.branch, title: t?.title }
  }

  /* ---------- machine health ---------- */

  /** how many tasks work here, against the limit: "3 of 5 working, 2 held" */
  /** why a task is held, in the words the command says it */
  private heldWords(why: HeldWhy, t: TaskRec) {
    const cap = this.engine.spaceCap(t)
    const choice = this.engine.taskChoice(t)
    return {
      slots: `all ${this.settings.machine().max} slots are taken`,
      machine: 'the machine is busy',
      turn: 'its turn in the line has not come: it starts at its turn, one start at a time (machine.startEvery)',
      models: 'every model of its space ran out, so it would only be cut off too, until the primary answers again',
      resume: 'the tasks that were cut off go back to work first',
      space: cap ? `${cap.shown}'s own limit of ${cap.max} tasks is taken` : 'its space is at its own limit',
      model: 'wait' in choice ? this.engine.capWaitLine(choice.wait) : 'its model is at its own limit',
      blocked:
        'wait' in choice ? `every model it may use is ${blockedWords(choice.wait).is}: ${blockedWords(choice.wait).fix}` : 'every model it may use is blocked (0 allowed): change its agent or a limit',
      zero: 'this machine is set to 0 tasks',
      spaceZero: `${cap?.shown ?? 'its space'} is set to 0 tasks`,
    }[why]
  }

  private workingLine() {
    const max = this.settings.machine().max
    const held = this.engine.heldTasks().length
    return `${this.engine.slotsWords(max)}${held ? `, ${held} held` : ''}`
  }

  /** this machine's numbers for the screen */
  private healthView(line?: StartLine) {
    const s = this.health.last
    if (!s || !has('health')) return undefined
    const held = line?.order ?? this.engine.heldTasks()
    return {
      meters: meters(s, this.settings.machine(), this.health.told()),
      herdr: this.agents.reachable,
      working: this.engine.working(),
      waiting: this.engine.waitingOnYou(),
      max: this.settings.machine().max ?? undefined,
      held: held.length,
      heldWhy: held[0] && this.engine.subOf(held[0], this.engine.statusOf(held[0]), false, line),
      at: clock(s.at),
      hostWarning: BOX || this.settings.get('app.hosts').trim() ? undefined : 'Only the loopback page works until app.hosts is set. On this machine run: shepherdr set app.hosts <host>.',
    }
  }

  /**
   * Something crossed its limit, or came back under: a card in the machine's home space's chat, and news for its
   * coordinator with the numbers and what uses it most. Only measured and told: what to do is the coordinator's call.
   */
  private async onHealth(e: HealthEvent) {
    if (!has('health')) return
    const s = e.sample
    const l = this.settings.machine()
    const load = (x: number | null) => +((x ?? 0) * s.cores).toFixed(1)
    const disk = s.disks.reduce((a, d) => (d.pct > a.pct ? d : a), s.disks[0])
    const short = shortage(s, l)
    const over: Record<Kind, string> = {
      cpu: `CPU load has stayed over ${load(l.alertLoad)} (${l.alertLoad}× its ${s.cores} cores) for 2 minutes: ${s.load.toFixed(1)} now`,
      memory: `memory is over ${l.alertMemory}%: ${Math.round((s.memUsed / s.memTotal) * 100)}% in use`,
      pressure: `the machine is short of memory or I/O, over for 2 minutes: ${short.length ? short.join(', ') : `swap ${swapPct(s)}% used`}`,
      disk: `${disk?.path === homedir() ? 'home' : disk?.path} is ${disk?.pct}% full (over ${l.alertDisk}%), ${Math.round(disk?.freeGb ?? 0)} GB free`,
      herdr: `herdr isn't answering (since ${clock(e.since ?? Date.now())}), so its agents can't hear anything`,
    }
    const back: Record<Kind, string> = {
      cpu: `CPU load is back under ${load(l.alertLoad)}: ${s.load.toFixed(1)} now`,
      memory: `memory is back under ${l.alertMemory}%`,
      pressure: `the machine is no longer short of memory or I/O: swap ${swapPct(s)}% used${s.memSome !== undefined ? `, memory pressure ${Math.round(s.memSome)}%` : ''}${s.ioSome !== undefined ? `, I/O pressure ${Math.round(s.ioSome)}%` : ''}`,
      disk: 'disk space is back under its limit',
      herdr: `herdr answers again; it was gone from ${clock(e.since ?? Date.now())} to ${clock(Date.now())}`,
    }
    // on its card, a few words
    const brief: Record<Kind, [string, string]> = {
      cpu: [`CPU load is high: ${s.load.toFixed(1)}`, 'CPU load is back to normal'],
      memory: [`memory is ${Math.round((s.memUsed / s.memTotal) * 100)}% used`, 'memory is back to normal'],
      pressure: [short.length ? `short: ${short.join(', ')}` : 'the machine is short', 'the machine is no longer short'],
      disk: [`${disk?.path === homedir() ? 'home' : disk?.path} is ${disk?.pct}% full`, 'disk space is back to normal'],
      herdr: ["herdr isn't answering", 'herdr answers again'],
    }
    const words = e.what === 'over' ? over[e.kind] : back[e.kind]
    const machine = placeId.home()
    const id = `health:${e.kind}:${e.what}:${Date.now()}`
    this.chats.post(machine, { id, card: { id, text: brief[e.kind][e.what === 'over' ? 0 : 1], health: { level: e.what === 'over' ? 'over' : 'ok', machine: NAME } } })
    if (this.watched.includes(machine)) this.emit('chat', machine)
    this.emit('snapshot')
    // for the main machine's home space, when this is another machine's worker (as news above), herdr gone too: it
    // still runs
    this.emit('news', { place: machine, line: words, kind: 'health', about: { kind: e.kind, what: e.what } })
    // herdr gone takes its agents with it, coordinators too: they hear of it once it is back
    if (e.kind === 'herdr' && e.what === 'over') return
    // browsers that finished tasks left open go first: a web game in one takes a core or two for nothing; a memory
    // problem (in use, in swap, or under pressure) lists what holds memory. An I/O wait closes no browser and lists no
    // process: a browser's frames are memory and CPU
    const mem = e.kind === 'memory' || (e.kind === 'pressure' && memoryOver(s, l))
    const swept = e.what === 'over' && (e.kind === 'cpu' || mem) ? await this.sweepBrowsers().catch(() => []) : []
    const procs =
      e.kind === 'cpu' || mem
        ? procLines(
            await topProcs(e.kind === 'cpu' ? 'cpu' : 'memory'),
            this.engine.tasks.filter((t) => !ended(t)),
            e.kind === 'cpu' ? 'cpu' : 'memory',
          )
        : []
    const what =
      e.what === 'back'
        ? e.kind === 'herdr'
          ? 'Agents it ran may have stopped with it: check which tasks need writing to again (shepherdr task list).'
          : 'If you paused or held tasks for it, they may go on now.'
        : e.kind === 'disk'
          ? "Decide what to do: clean up (finished tasks' leftovers, caches, /tmp), pause tasks, or tell the human."
          : 'Decide what to do: pause tasks (shepherdr task pause <id>; a message to one lets it go on), queue them after others (shepherdr task queue <id> --after <ids>), or tell the human.'
    const closed = swept.length ? [`Shepherdr closed ${swept.length} shared browser${swept.length > 1 ? 's' : ''} that finished tasks left open (${swept.join(', ')}).`] : []
    const text = [`Machine ${NAME}: ${words}.`, summary(s), `Tasks: ${this.workingLine()}.`, ...closed, ...procs, what].join('\n')
    const mode = this.places.mode(machine)
    if (e.what === 'over') this.fireTaskAutomations({ event: 'health' }, machine)
    if (!this.wakes(machine, { event: 'health' }, `Machine ${NAME}: ${words}`)) return
    const tail = `${mode === 'regular' ? 'Act on it if the human asked you to handle such things.' : 'Act on it by your machine health rules.'} If it can’t wait, alert the human with shepherdr alert and say why. A card in this chat already shows the human the news: ${REPLY_AFTER_CARD}`
    this.agents.send(machine, hidden(`${text}\n${tail}`, 'health', { kind: e.kind, what: e.what }), { ensure: this.starter(machine) }).catch(() => undefined)
  }

  /** a task now waits on you, is done, or stalled: one small update card in its space's chat, one line of a few
   *  words; its summary is in the task (the main machine's home space's coordinator picks what buzzes) */
  private onCard(t: TaskRec, status: TaskStatus, sub: string) {
    const id = status === 'work' ? `card:${t.id}:stalled:${Date.now()}` : `card:${t.id}:${t.posted}`
    const text = status === 'done' ? (t.closed ? 'is done, nothing to merge' : 'is merged') : status === 'ready' ? 'is ready to merge' : status === 'work' ? sub : `needs you: ${sub}`
    this.chats.post(t.project, { id, card: { id, task: t.id, status, text, pr: t.pr } })
    this.carded = t.id
    if (this.watched.includes(t.project)) this.emit('chat', t.project)
    // what it asks, kept on its card though no one looks yet
    else if (status === 'need') this.syncAsks(t.project)
  }

  alert(a: Alert) {
    if (has('alerts')) this.emit('alert', a)
  }

  /* ---------- automations ---------- */

  private fireTaskAutomations(h: Happened, project: string, task?: string) {
    // a task an automation added sets off no automation on being added: one could add tasks without end
    if (h.event === 'added' && task && this.engine.task(task)?.by.startsWith(BY_AUTOMATION)) return
    for (const a of this.automations.on(h, project)) this.fire(a)
  }

  private runSchedules() {
    for (const a of this.automations.dueNow(this.settings.zone())) this.fire(a, true)
    this.profileSchedules.tick()
  }

  /** an automation runs (timed: on its time rule): a new task from its template, with a fresh agent of its own */
  private fire(a: Automation, timed = false) {
    const p = this.places.space(a.place)
    try {
      if (!p) throw new Error('Its space is gone')
      const t = this.engine.add({ project: p.name, title: a.task.title, desc: a.task.desc, by: `${BY_AUTOMATION} “${a.name}”`, agent: a.task.agent, set: a.task.set })
      this.automations.fired(a, { task: t.id }, Date.now(), timed)
      return t
    } catch (e) {
      this.automations.fired(a, { error: (e as Error).message }, Date.now(), timed)
      this.emit('snapshot')
      return undefined
    }
  }

  /** a space's automation: added (by the command only), paused or on again, run now, removed */
  private automation(
    place: string,
    op: 'add' | 'pause' | 'resume' | 'run' | 'remove',
    name: string | undefined,
    to?: { name: string; when?: string; on?: string; title: string; brief?: string; agent?: Template['agent']; set?: Record<string, string> },
  ) {
    if (!this.places.space(place)) throw new Error('Automations add tasks to a space with a repo: pick one (--space NAME)')
    if (op === 'add') {
      const t = to!
      const task: Template = {
        title: checkTitle(t.title),
        ...(t.brief?.trim() ? { desc: t.brief.trim() } : {}),
        ...(t.agent ? { agent: t.agent } : {}),
        ...(t.set && Object.keys(t.set).length ? { set: t.set } : {}),
      }
      const time = t.when?.trim() ? timeRule(t.when) : 'off'
      const on = t.on?.trim() ? eventRules(t.on) : []
      if (!t.name?.trim()) throw new Error('An automation needs a name')
      const x = this.automations.add({ place, name: t.name.trim(), trigger: { ...(time !== 'off' ? { time } : {}), ...(on.length ? { on } : {}) }, task })
      this.emit('snapshot')
      return x
    }
    const x = this.automations.find(place, name ?? '')
    if (!x) throw new Error(`No automation “${name}” here`)
    if (op === 'remove') this.automations.remove(place, x.name)
    else if (op === 'run') {
      const t = this.fire(x)
      if (!t) throw new Error(x.runs?.at(-1)?.error ?? 'It could not add its task')
      this.emit('snapshot')
      return t
    } else this.automations.pause(place, x.name, op === 'resume')
    this.emit('snapshot')
    return x
  }

  /* ---------- acting ---------- */

  async act(a: Action): Promise<unknown> {
    // gate before the peer branch: a write aimed at another machine must pass this machine's own wall before it is
    // forwarded, or the main would be an open door to every worker's alert command (SEC-04)
    if (a.type === 'setting' && EXECUTABLE_KEYS.has(a.key) && a.capability !== this.writeCapability)
      return { ok: false, error: 'Set it in Settings: a command here can only be changed from this page.' }
    const peer = this.peers?.ownerOfAction(a)
    if (peer) return this.peers!.act(peer, a)
    return this.actLocal(a)
  }

  private async actLocal(a: Action): Promise<unknown> {
    switch (a.type) {
      case 'send': {
        // a slash command goes into the CLI as you typed it, for the CLI to run
        if (isCommand(a.text) && !a.reply) return this.slashCommand(a.chat, a.text.trim(), a.attachments ?? [], a.cid)
        const space = this.spaceOf(a.chat, a.space)
        if (space) return this.replyHere(space, a)
        // your words answer the choice cards still open there: they quote them
        if (this.chats.closeAsks(a.chat, a.text)) this.emit('snapshot')
        return this.send(a.chat, this.replying(a.chat, a.text, a.reply), a.attachments ?? [], false, a.cid)
      }
      case 'react':
        return this.react(a.chat, a.message, a.emoji)
      case 'answer':
        return this.answer(a)
      case 'advise':
        return this.advise(a.chat, a.question, false, a.note)
      case 'secret': {
        // kept on the main machine, whichever machine it is for: a worker never gets one from the screen
        if (BOX) return { ok: false, error: 'Secrets are kept on the main machine.' }
        const value = a.value === null ? null : String(a.value ?? '').replace(/[\r\n]+$/, '')
        const r = this.vault.set(a.level, a.name, value)
        if (!r.ok) return r
        this.emit('snapshot')
        // the agent that asked for it is told, by name, wherever it runs
        if (a.card && value !== null) await this.act({ type: 'secret-saved', chat: a.card.chat, card: a.card.id, name: a.name, level: a.level })
        return { ok: true }
      }
      case 'secret-saved': {
        const posted = this.chats.log(a.chat).posted.find((x) => x.id === a.card && x.secret?.name === a.name)
        if (!posted?.secret || !this.vault.has(a.level, a.name)) return { ok: false, error: 'That secret is not kept there.' }
        const where = posted.secret.levels.find((l) => l.id === a.level)?.label ?? this.secretLevelName(a.level)
        this.chats.post(a.chat, { id: a.card, secret: { ...posted.secret, saved: where } })
        await this.send(a.chat, line.secret(this.user, a.name, where), [], true)
        this.emit('chat', a.chat)
        return { ok: true }
      }
      case 'artifact-send':
      case 'artifact-note':
      case 'artifact-say': {
        const x = this.artifacts.get(a.artifact)
        if (!x) return { ok: false, error: 'That artifact is gone.' }
        const to = this.keeperOf(x)
        const art = line.artifact(x.title, x.id, a.v)
        if (a.type === 'artifact-send') this.artifacts.sent(x, a.v, a.text)
        const text =
          a.type === 'artifact-send' ? line.artifactSend(this.user, art, a.text) : a.type === 'artifact-say' ? line.artifactSay(this.user, art, a.text) : line.note(this.user, art, a.target, a.note)
        await this.send(to, text, [], true)
        return { to: this.chatName(to) }
      }
      case 'artifact-delete': {
        if (!this.artifacts.remove(a.artifact)) return { ok: false, error: 'That artifact is gone.' }
        this.emit('snapshot')
        return {}
      }
      case 'browser-notes': {
        if (!this.browsers || !a.notes?.length) return { ok: false }
        // a shot goes in only from this chat's own inbox, where Mark up saved it
        const inbox = join(boxDir(), 'inbox', chatDir(a.chat))
        const notes = a.notes.map((n) => ({
          comment: String(n.comment ?? ''),
          pick: { ...n.pick, shot: n.pick.shot && dirname(n.pick.shot) === inbox && /^[\w-]+-note-[\w-]+\.png$/.test(n.pick.shot.split('/').pop()!) ? n.pick.shot : undefined },
        }))
        const shots = notes.map((n) => n.pick.shot).filter((x): x is string => !!x)
        await this.send(a.chat, line.browserNotes(this.user, { url: a.url, title: a.title, viewport: a.viewport }, notes), shots, true)
        return {}
      }
      case 'automation':
        try {
          // the screen only pauses, runs or removes one: agents add and change them, through the command
          if (!['pause', 'resume', 'run', 'remove'].includes(a.op)) throw new Error('Ask the coordinator in the chat to add or change an automation')
          this.automation(a.place, a.op, a.name)
          return { ok: true }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      case 'mode': {
        const mode = asMode(a.mode)
        if (!mode) return { ok: false, error: 'No such mode.' }
        if (mode === 'autopilot' && !has('autopilot')) return { ok: false, error: 'Autopilot is not in the plugin list.' }
        if (this.places.mode(a.place) === mode) return {}
        this.places.setMode(a.place, mode)
        this.heartbeats.switched(a.place, mode === 'autopilot')
        // off: a Run now that waited has nothing to go through any more
        if (mode !== 'autopilot') this.wakeQueue.forget(a.place)
        // a small card in the place's chat marks when the mode began; the coordinator is told quietly
        const id = `mode:${mode}:${Date.now()}`
        this.chats.post(a.place, { id, card: modeCard(id, mode) })
        if (this.watched.includes(a.place)) this.emit('chat', a.place)
        if (this.agents.status(a.place) !== 'gone')
          await this.agents.send(
            a.place,
            hidden(
              `Autopilot is now ${mode === 'autopilot' ? 'on: you also work on your own, by your Autopilot rules, and get a heartbeat while idle' : 'off: do what the human asks, nothing on your own, and no more heartbeats'}. A card in this chat already tells the human: don't announce it, reply with only <no-reply>reason</no-reply>.`,
              'mode',
              { mode },
            ),
          )
        this.emit('snapshot')
        return {}
      }
      case 'heartbeat':
        try {
          if (a.op !== 'run') throw new Error('Only Run now: shepherdr heartbeat run [<space>] wakes it from a terminal.')
          const { queued } = this.wake(a.place)
          return { ok: true, queued }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      case 'model':
      case 'effort':
        return { ok: false, error: 'Use the + menu agent controls and Restart to apply model or effort changes. Chat and work are preserved.' }
      case 'keys':
        await this.agents.keys(a.chat, a.keys)
        return {}
      case 'text':
        await this.agents.text(a.chat, a.text)
        return {}
      case 'call':
        return {}
      case 'setting': {
        if (a.key.startsWith('taskIds.')) {
          const p = a.place && this.places.space(a.place)
          if (!p) return { ok: false, error: 'Select a repository space in Settings.' }
          try {
            this.engine.taskIds.ensure(a.place!, p.key)
            p.key = this.engine.taskIds.set(a.place!, a.key, a.value).prefix
            this.places.save()
            this.emit('snapshot')
            return { ok: true }
          } catch (e) {
            return { ok: false, error: (e as Error).message }
          }
        }
        if (a.key === 'space.base') {
          if (!a.place || !a.value) return { ok: false, error: 'Choose a repository space and branch.' }
          try {
            await this.places.setBase(a.place, a.value)
            this.emit('snapshot')
            return { ok: true }
          } catch (e) {
            return { ok: false, error: (e as Error).message }
          }
        }
        // a plugin's switch: the human's own list, on the main machine
        if (a.key.startsWith(PLUGIN_KEY)) {
          const r = setPluginOn(a.key.slice(PLUGIN_KEY.length), a.value !== 'off')
          if (r.ok) this.emit('snapshot')
          return r
        }
        // a space's HEARTBEAT.md: its own file
        if (a.key === 'heartbeat.md') {
          const at = this.placeList().find((p) => p.id === a.place)
          if (!at) return { ok: false, error: 'No such place.' }
          this.heartbeats.write(at.id, a.value ?? '')
          this.emit('snapshot')
          return { ok: true }
        }
        // its level: Everywhere (all, or none), this machine (its m: id), or one of its spaces
        const pr = a.place?.startsWith('p:') ? this.spaceKey(a.place) : undefined
        if (a.place?.startsWith('p:') && !pr) return { ok: false, error: 'No such space.' }
        if (a.key === 'space.priority' && pr === '~') return { ok: false, error: HOME_NO_PLACE }
        const r = this.settings.set(a.key, a.value, pr ? { space: pr } : a.place?.startsWith('m:') ? 'machine' : 'all')
        if (r.ok) this.settingChanged(a.key)
        return r
      }
      case 'space-order': {
        // a space's move up or down the queue: every value it writes, as one write (settings.ts setMany), so two moves
        // can never interleave and a refused one leaves none of its values behind
        const moves = a.moves.flatMap((m) => {
          const pr = m.place.startsWith('p:') ? this.spaceKey(m.place) : undefined
          return pr && pr !== '~' ? [{ key: 'space.priority', value: m.value, level: { space: pr } as Level }] : []
        })
        if (!moves.length || moves.length !== a.moves.length) return { ok: false, error: 'A move names a space of this machine, and never the home space.' }
        const r = this.settings.setMany(moves)
        // a space's place is a setting the Limits view shows: dropped, as the setting action's own writes are
        if (r.ok) {
          this.dropViews()
          this.emit('snapshot')
        }
        return r
      }
      case 'settings-at': {
        // Settings → Models' bulk writes (a copy, Set for every space, a chain's edit): every value at one place as one write
        // (settings.ts setMany), so it lands whole or not at all; the waiting tasks are asked about once, the screen told once
        const pr = a.place?.startsWith('p:') ? this.spaceKey(a.place) : undefined
        if (a.place?.startsWith('p:') && !pr) return { ok: false, error: 'No such space.' }
        if (a.writes.some((w) => ownAction(w.key))) return { ok: false, error: 'That setting is written alone.' }
        const level: Level = pr ? { space: pr } : a.place?.startsWith('m:') ? 'machine' : 'all'
        const r = this.settings.setMany(a.writes.map((w) => ({ key: w.key, value: w.value, level })))
        if (!r.ok) return r
        for (const key of new Set(a.writes.map((w) => w.key))) this.settingChanged(key)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'model-chain': {
        // the row's own scope only; Settings writes the whole chain after every entry has passed validation
        const pr = a.place?.startsWith('p:') ? this.spaceKey(a.place) : undefined
        if (a.place?.startsWith('p:') && !pr) return { ok: false, error: 'No such space.' }
        const level: Level = pr ? { space: pr } : a.place?.startsWith('m:') ? 'machine' : 'all'
        const r = this.settings.chainOp(a.role, a, level)
        if (r.ok) this.chainWritten([a.role])
        return r
      }
      case 'chain-default': {
        // a level's chain at Everywhere, and the levels that repeat it reset, in one write; planned again from the settings as
        // they are now, so what is applied is what the preview said at that moment
        const r = chainDefault(this.chainSite(), a.role, a.place, a.reset, a.keep)
        if ('error' in r) return { ok: false, error: r.error }
        if (!a.apply) return { ok: true, plan: r.plan }
        const done = this.settings.setMany(r.moves)
        if (!done.ok) return { ok: false, error: done.error }
        this.chainWritten([a.role])
        return { ok: true, plan: r.plan }
      }
      case 'models-replace': {
        const site = this.chainSite()
        if (!a.from || !a.to) return { ok: true, named: namedModels(site) }
        const r = replaceModel(site, a.from, a.to)
        if ('error' in r) return { ok: false, error: r.error, named: namedModels(site) }
        if (!a.apply) return { ok: true, named: namedModels(site), plan: r.plan }
        const done = this.settings.setMany(r.moves)
        if (!done.ok) return { ok: false, error: done.error, named: namedModels(site) }
        this.chainWritten([...new Set(r.plan.slots.map((x) => x.role))])
        return { ok: true, named: namedModels(site), plan: r.plan }
      }
      case 'models-matrix':
        return modelsMatrix(this.settings, { host: HOST, name: NAME }, this.matrixSpaces(), {
          out: (key) => this.engine.outNow?.(key),
          quota: (key, level) => this.quotaAt(key, level),
          ...(a.place ? { include: a.place } : {}),
          ...(a.priority ? { priority: true } : {}),
        })
      case 'models-summary':
        return this.summaryNow()
      case 'models-available':
        return availableView(this.availableInput())
      case 'models-move-blocked': {
        // the human's own request, never run by itself: the plan as the settings read it now, applied whole or not at all
        const plan = movePlan(this.availableInput())
        if (!a.apply) return { ok: true, move: plan }
        const r = applyMove(this.settings, plan)
        if (!r.ok) return { ok: false, error: r.error }
        for (const key of r.keys) this.settingChanged(key)
        return { ok: true, move: plan }
      }
      case 'model-ranking':
        return this.modelRanking(a)
      case 'model-catalog':
        if (a.refresh) await this.refreshCatalog()
        return this.catalog.view(Date.now(), tierIn(this.settings), (e) => this.tests.get(e.key)?.result)
      case 'model-tests':
        return this.testsNow()
      case 'model-test-run':
        return this.testOneModel(a.key)
      case 'model-policy':
        // a worker keeps no policy: it answers the view with the policy off
        return BOX ? offView(Date.now()) : this.policy.view(Date.now())
      case 'model-policy-apply':
      case 'model-policy-dismiss':
      case 'model-policy-undo':
        // the human's own request, on the main machine only; the answer is the view after it
        if (BOX) return { ok: false, error: POLICY_ON_MAIN, policy: offView(Date.now()) }
        return policyAnswer(this.policy, a, Date.now())
      case 'ranking-weights': {
        const weights = this.evalLedger.setCustomWeights(a.weights)
        this.emit('snapshot')
        return { ok: true, weights }
      }
      case 'task-rate': {
        if (!this.engine.task(a.id) && !this.evalLedger.taskOf(a.id)) return { ok: false, error: 'No such task.' }
        const rating = this.evalLedger.rateTask(a.id, a.vote ? { vote: a.vote, ...(a.tags?.length ? { tags: a.tags } : {}), ...(a.note ? { note: a.note } : {}), at: Date.now() } : null)
        this.emit('snapshot')
        return { ok: true, rating }
      }
      case 'limits-view':
        return this.limitsNow(periodOf(a.period) ?? { kind: 'all' })
      case 'queue-view':
        return this.queueNow()
      case 'quota-refresh':
        return this.quotas.refresh()
      case 'profiles':
        return BOX ? { profiles: [], active: 'Custom', unavailable: PROFILES_ON_MAIN } : this.profiles.view()
      case 'profile-save': {
        if (BOX) return { ok: false, error: PROFILES_ON_MAIN }
        const r = this.profiles.save(a.name, { limits: a.limits, force: a.force })
        if (r.ok) this.emit('snapshot')
        return r
      }
      case 'profile-preview':
        if (BOX) return { ok: false, error: PROFILES_ON_MAIN }
        return this.profiles.preview(a.name)
      case 'profile-apply':
        if (BOX) return { ok: false, error: PROFILES_ON_MAIN }
        return this.profiles.apply(a.name)
      case 'profile-undo':
        if (BOX) return { ok: false, error: PROFILES_ON_MAIN }
        return this.profiles.undo()
      case 'profile-rename':
      case 'profile-delete': {
        if (BOX) return { ok: false, error: PROFILES_ON_MAIN }
        const r = a.type === 'profile-rename' ? this.profiles.rename(a.name, a.to) : this.profiles.remove(a.name)
        if (r.ok) this.emit('snapshot')
        return r
      }
      case 'profile-schedule': {
        // a new schedule (no id), or a change of one: its rule, waiting tasks, on or off
        if (BOX) return { ok: false, error: PROFILES_ON_MAIN }
        const r = a.id ? this.profileSchedules.edit(a.name, a.id, { rule: a.rule, waiting: a.waiting, on: a.on }) : this.profileSchedules.add(a.name, a.rule ?? '', { waiting: a.waiting, on: a.on })
        if (r.ok) this.emit('snapshot')
        return r
      }
      case 'profile-schedule-remove': {
        if (BOX) return { ok: false, error: PROFILES_ON_MAIN }
        const r = this.profileSchedules.remove(a.name, a.id)
        if (r.ok) this.emit('snapshot')
        return r
      }
      case 'apply-to-waiting': {
        // a task agent's or a reviewer's Setting changed at a level: the tasks that wait for it take what it names now
        // (the dialog after the change asks first, with dry: true, which only counts)
        if (!waitingKind(a.key)) return { ok: false, error: a.key.startsWith('advisor.') ? ADVISOR_AT_ONCE : `${a.key} is not a task agent or reviewer setting.` }
        const pr = a.place?.startsWith('p:') ? this.spaceKey(a.place) : undefined
        if (a.place?.startsWith('p:') && !pr) return { ok: false, error: 'No such space.' }
        const r = this.applyWaiting(a.key, pr ? { space: pr } : 'machine', !!a.dry)
        return { ok: true, ...r, spaces: r.spaces.map((s) => ({ name: s.name, words: harnessWords(fitHarness(s.on)), changed: s.changed })) }
      }
      case 'archive': {
        const t = this.engine.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        if (a.on) await this.engine.archive(t.id)
        else this.engine.unarchive(t.id)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'pin': {
        const t = this.engine.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        if (a.on && t.archived) return { ok: false, error: `${t.id} is archived.` }
        this.engine.pin(t.id, a.on)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'priority-info': {
        const t = this.engine.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        return { ok: true, ...this.cliCommands.levelInfo(t) }
      }
      case 'priority-level': {
        // the action is JSON from a browser or another machine's server: a level that is none of the three would be read as
        // normal and logged as what it was not, and a reason that is not text is no reason
        if (!isPriorityLevel(a.level)) return { ok: false, error: NOT_A_PRIORITY }
        const t = this.engine.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        // the human's, so it is never held to coordinator.maxPriority and needs no reason; the answer is the command's own words
        try {
          return { ok: true, said: await this.cliCommands.levelSet(t, a.level, { by: 'the human', why: typeof a.why === 'string' ? a.why : undefined, now: a.now }) }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      }
      case 'pause': {
        const t = this.engine.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        try {
          await this.engine.pause(t.id)
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
        this.emit('snapshot')
        return { ok: true }
      }
      case 'stop': {
        const t = this.engine.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        try {
          await this.engine.stopTask(t.id)
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
        this.emit('snapshot')
        return { ok: true }
      }
      case 'steer': {
        // Send now on a message Claude Code queued while it works: its Ctrl+Enter, only while its screen offers it
        if (await this.agents.steerNow(a.chat)) return { ok: true }
        return { ok: false, error: "It couldn't take it now." }
      }
      case 'restart-info': {
        try {
          const x = this.restartable(a.chat)
          const info = restartInfo({
            role: x.role,
            space: x.space,
            on: x.on,
            onKnown: !!this.agents.record(a.chat),
            want: x.want,
            kinds: Object.keys(CLI_NAME).filter(this.engine.installed),
            working: this.agents.status(a.chat) === 'working',
          })
          // a task that waits to start: what its go starts it on (engine.ts taskChain), Start with…'s pick among them
          const starts = x.t && ['queued', 'todo', 'scheduled'].includes(this.engine.statusOf(x.t)) ? this.engine.taskChain(x.t)[0]?.h : undefined
          return { ok: true, info: { ...info, ...(starts ? { starts: fitHarness(starts) } : {}), clis: withRooms(info.clis, this.roomInput(x.space ?? '', x.t ? x.t.id : a.chat)) } }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      }
      case 'restart': {
        try {
          if (!a.kind) return { ok: true, on: await this.restart(a.chat, {}) }
          const kind = kindOf(a.kind)
          if (!kind) return { ok: false, error: `No CLI called ${a.kind}.` }
          return { ok: true, on: await this.restart(a.chat, { kind, model: a.model ?? '', effort: a.effort ?? '' }, !!a.save) }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      }
      case 'live-switch': {
        try {
          const kind = kindOf(a.kind)
          if (!kind) return { ok: false, error: `No CLI called ${a.kind}.` }
          const problem = harnessProblem({ kind, model: a.model, effort: a.effort })
          if (problem) return { ok: false, error: problem }
          return { ok: true, ...(await this.liveSwitch(a.chat, { kind, model: a.model, effort: a.effort })) }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      }
      case 'start-with': {
        const t = this.engine.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        try {
          const kind = kindOf(a.kind)
          if (!kind) return { ok: false, error: `No CLI called ${a.kind}.` }
          const on: Harness = { kind, ...(a.model ? { model: a.model } : {}), ...(a.effort ? { effort: a.effort } : {}) }
          const problem = harnessProblem(on)
          if (problem) return { ok: false, error: problem }
          // a model kept for a higher priority than this task's: the human's choice runs on it, with a warning that says so
          const warning = this.engine.keptChosen(t, on)
          this.engine.setWorker(t.id, on)
          this.emit('snapshot')
          return { ok: true, ...(warning ? { warning } : {}) }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      }
      case 'start-now': {
        const t = this.engine.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        try {
          const kind = a.kind ? kindOf(a.kind) : undefined
          if (a.kind && !kind) return { ok: false, error: `No CLI called ${a.kind}.` }
          const on: Harness | undefined = kind ? { kind, ...(a.model ? { model: a.model } : {}), ...(a.effort ? { effort: a.effort } : {}) } : undefined
          const problem = on ? harnessProblem(on) : undefined
          if (problem) return { ok: false, error: problem }
          const warning = on ? this.engine.keptChosen(t, on) : undefined
          const r = await this.engine.startNow(t.id, on)
          this.emit('snapshot')
          return { ok: true, ...(r.held ? { held: this.heldWords(r.held, t) } : {}), ...(warning ? { warning } : {}) }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      }
      case 'restart-all': {
        try {
          return { ok: true, ...(await this.restartAllCoordinators()) }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      }
      case 'model-pin': {
        const kind = kindOf(a.kind)
        if (!kind) return { ok: false, error: `No CLI called ${a.kind}.` }
        const m = findModel(kind, a.model)
        if (!m) return { ok: false, error: `${CLI_NAME[kind] ?? kind} has no model ${a.model}.` }
        pinModel(kind, m.id, !!a.on)
        // Settings' model rows lead with the pins too
        this.emit('snapshot')
        return { ok: true, ...picksOf(kind) }
      }
      case 'close': {
        const t = this.engine.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        if (t.closed || t.merged) return { ok: false, error: `${t.id} is Done already (${t.closed ? 'nothing to merge' : 'merged'}).` }
        // work main lacks stays in its worktree and branch, but the screen asks first
        const held = a.force ? [] : await this.engine.holds(t)
        if (held.length) return { ok: false, held: held.map(heldWords) }
        try {
          const { kept } = await this.engine.close(t.id)
          this.emit('snapshot')
          return { ok: true, kept }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      }
      case 'space-remove': {
        const pr = this.places.space(a.place)
        if (!pr && a.place === placeId.home()) return { ok: false, error: `${this.places.nameOf(a.place)} is ${NAME}'s home space: it can be renamed, not removed.` }
        if (!pr) return { ok: false, error: 'That space is gone already.' }
        try {
          await this.removeSpace(pr.name)
          return { ok: true }
        } catch (e) {
          return { ok: false, error: (e as Error).message }
        }
      }
      case 'read': {
        if (!a.chats || typeof a.chats !== 'object') return { ok: false, error: 'No chats to mark read.' }
        if (this.unread.mark(a.chats)) this.emit('snapshot')
        return { ok: true }
      }
      case 'rename': {
        const name = typeof a.name === 'string' ? a.name.replace(/\s+/g, ' ').trim() : null
        if (this.places.sections[a.id] || a.id === PINNED) {
          const emoji = a.emoji === undefined ? undefined : asEmoji(a.emoji)
          const bad = emoji === null ? 'One emoji at a time.' : renameSection(this.places.sections, a.id, name ?? '', emoji)
          if (bad) return { ok: false, error: bad }
          this.places.saveSections()
          this.emit('snapshot')
          return { ok: true }
        }
        const { places, machines } = this.listed()
        const m = machines.find((x) => x.id === a.id)
        const p = places.find((x) => x.id === a.id)
        if ((!p && !m) || name === null) return { ok: false, error: 'Nothing to rename.' }
        const emoji = a.emoji === undefined ? undefined : asEmoji(a.emoji)
        if (emoji === null || (emoji !== undefined && !m)) return { ok: false, error: 'Only a machine takes an emoji, one at a time.' }
        if (name.length > NAME_MAX) return { ok: false, error: `A name fits ${NAME_MAX} characters.` }
        if (m && name && machines.some((x) => x.id !== m.id && x.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: `A machine is called ${name} already.` }
        // a space's name follows the space rules, its own on its machine
        const bad =
          p && name
            ? nameProblem(
                name,
                places.filter((x) => x.machine === p.machine && x.id !== p.id).map((x) => x.name),
              )
            : undefined
        if (bad) return { ok: false, error: bad }
        this.places.rename(a.id, name)
        if (emoji !== undefined) this.places.setEmoji(a.id, emoji)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'order': {
        if (typeof a.under !== 'string' || !Array.isArray(a.ids) || !a.ids.every((x) => typeof x === 'string')) return { ok: false, error: 'No order to keep.' }
        this.places.setOrder(a.under, a.ids)
        this.emit('snapshot')
        return { ok: true }
      }
      case 'move': {
        if (typeof a.id !== 'string' || typeof a.to !== 'string') return { ok: false, error: 'Nothing to move.' }
        const { places, machines } = this.listed()
        const bad = moveSpace(this.places.order, this.places.sections, places, machines, a.id, a.to, typeof a.before === 'string' ? a.before : undefined)
        if (bad) return { ok: false, error: bad }
        this.places.saveSections()
        this.emit('snapshot')
        return { ok: true }
      }
      case 'section': {
        if (a.op === 'delete') {
          if (!this.places.sections[a.id] || a.id === PINNED) return { ok: false, error: a.id === PINNED ? 'Pinned stays.' : 'No such section.' }
          deleteSection(this.places.sections, this.places.order, a.id)
        } else {
          const name = typeof a.name === 'string' ? a.name.replace(/\s+/g, ' ').trim() : ''
          const emoji = a.emoji === undefined ? '' : asEmoji(a.emoji)
          const machine = typeof a.machine === 'string' && a.machine ? a.machine : undefined
          const { machines } = this.listed()
          if (emoji === null) return { ok: false, error: 'One emoji at a time.' }
          if (machine && !machines.some((m) => m.machine === machine)) return { ok: false, error: 'No such machine.' }
          const bad = sectionProblem(this.places.sections, name, machine)
          if (bad) return { ok: false, error: bad }
          const id = newSection(this.places.sections, this.places.order, { name, ...(emoji ? { emoji } : {}), ...(machine ? { machine } : {}) }, machines)
          this.places.saveSections()
          this.emit('snapshot')
          return { ok: true, id }
        }
        this.places.saveSections()
        this.emit('snapshot')
        return { ok: true }
      }
      case 'delete': {
        const t = this.engine.task(a.chat.split('/')[0])
        if (!t) return { ok: false, error: 'No such task.' }
        try {
          const left = await this.deleteTask(t.id, !!a.force)
          return { ok: true, left }
        } catch (e) {
          // the work it holds, in words without its paths ("uncommitted changes"): the screen offers to lose it
          const { message, held, stopped } = e as Error & { held?: string[]; stopped?: boolean }
          if (!held) return { ok: false, error: message }
          return { ok: false, held: held.map(heldWords), stopped }
        }
      }
    }
  }

  /** what you write: a coordinator wakes for it (resumed with its memory); a task agent is resumed if it finished.
   *  keepAsks: a card's own answer or a close without one, which leaves the chat's other cards as they were (a message
   *  typed answers them all) */
  private async send(key: string, text: string, files: string[], fromScreen = false, cid?: string, opts: { keepAsks?: boolean } = {}) {
    const at = Date.now()
    const lines = files.map((p) =>
      line.attach(
        this.user,
        p
          .split('/')
          .pop()!
          .replace(/^[a-z0-9]+-/, ''),
        p,
      ),
    )
    const full = [text, ...lines].filter(Boolean).join('\n')
    if (!full) return {}
    // whatever you send answers the choice cards still open there: the place's dot no longer waits on them
    if (!opts.keepAsks && this.chats.closeAsks(key)) this.emit('snapshot')
    // a task held before it ever started has no agent: what you write starts it now, on its brief and your words
    if (key.includes('/') && this.engine.unstarted(key.split('/')[0])) {
      await this.engine.tell(key.split('/')[0], full)
      this.emit('chat', key)
      return { waiting: true, at }
    }
    const ensure = key.includes('/') ? () => this.resumeTaskAgent(key) : () => this.coordinator(key)
    if (!key.includes('/') && this.agents.status(key) === 'gone') await this.coordinator(key).catch(() => undefined)
    // a task's agent at rest that your words take back to work is brought up to its base first (engine.beforeWords)
    const note = key.includes('/') ? await this.engine.beforeWords(key.split('/')[0]) : undefined
    const r = await this.agents.send(key, note ? `${full}\n\n${note}` : full, { ensure, cid })
    if (key.includes('/')) this.engine.youWrote(key, { since: at })
    void fromScreen
    this.emit('chat', key)
    // at: when it began to go in, by this machine's clock: the log has it after that (a screen matching what it sent
    // without the id goes by it)
    return { waiting: r.waiting, waitsFor: r.waitsFor, at }
  }

  /** a slash command you typed: into the CLI as typed, once its turn is over, and no answer to a card or go for a
   *  queued task. Files with it follow as a message of their own. */
  private async slashCommand(key: string, text: string, files: string[], cid?: string) {
    // a task held before it ever started has no CLI yet: your words start it
    if (key.includes('/') && this.engine.unstarted(key.split('/')[0])) return this.send(key, text, files, false, cid)
    const at = Date.now()
    const ensure = key.includes('/') ? () => this.resumeTaskAgent(key) : () => this.coordinator(key)
    if (!key.includes('/') && this.agents.status(key) === 'gone') await this.coordinator(key).catch(() => undefined)
    const r = await this.agents.send(key, text, { ensure, cid, idle: true, command: true })
    if (key.includes('/')) this.engine.youWrote(key, { go: false, since: at })
    if (files.length) await this.send(key, '', files)
    this.emit('chat', key)
    return { waiting: r.waiting, waitsFor: r.waitsFor, at }
  }

  /** your words as a reply to a message, quoting its start (a file by its name); plain words when it is gone */
  private replying(key: string, text: string, reply?: string) {
    if (!reply) return text
    const m = this.chats.chat(key).messages.find((x) => x.id === reply)
    const art = !m?.text && m?.artifact && this.artifacts.get(m.artifact.id)
    const quoted = m?.text ?? m?.file?.name
    if (!quoted && !art) return text
    const l = art ? line.replyArtifact(this.user, line.artifact(art.title, art.id, m.artifact!.v), text) : line.reply(this.user, quoted!, text)
    rememberReply(l, reply)
    return l
  }

  private resumeTaskAgent(key: string) {
    return this.engine.resume(key.split('/')[0])
  }

  /** the way a message behind the chat (news, a heartbeat, a health line, a provider's retry) starts its agent again:
   *  never one whose last start failed, which is the human's to try again by writing (start.ts), and what waits for it
   *  goes in at once when it does */
  private starter(key: string) {
    return () => (this.engine.startFailedAt(key) !== undefined ? Promise.resolve(null) : key.includes('/') ? this.resumeTaskAgent(key) : this.coordinator(key))
  }

  private async react(key: string, messageId: string, emoji: string) {
    if (!has('reactions')) return { ok: false }
    const chat = this.chats.chat(key)
    const m = chat.messages.find((x) => x.id === messageId)
    // an artifact's card by its title, id and the version posted
    const art = !m?.text && !m?.file && m?.artifact && this.artifacts.get(m.artifact.id)
    if (!m || !(m.text || m.file || art)) return { ok: false }
    const mine = m.reactions?.find((r) => r.emoji === emoji && (r.by === 'me' || r.by === 'both'))
    // a file is named with its path: two files may share a name
    const f = m.text ? undefined : m.file
    const text = art
      ? (mine ? line.unreactArtifact : line.reactArtifact)(this.user, emoji, line.artifact(art.title, art.id, m.artifact!.v))
      : f
        ? (mine ? line.unreactFile : line.reactFile)(this.user, emoji, f.name, f.path)
        : (mine ? line.unreact : line.react)(this.user, emoji, m.text!)
    await this.agents.send(key, text, { reaction: { message: messageId, emoji }, ensure: key.includes('/') ? () => this.resumeTaskAgent(key) : () => this.coordinator(key) })
    this.emit('chat', key)
    return {}
  }

  private menuAnswers = new Set<string>()

  /** by: who answered, when it was not the human (the advisor): its words name it */
  private async answer(a: Extract<Action, { type: 'answer' }>, by?: string) {
    const key = a.chat
    const qid = a.question
    // the advisor's suggestion: sent as the human's own answer, or left to them (never a chat line of its own)
    if (qid.startsWith('advice:')) return this.adviceAnswered(qid, a.choice, !!a.dismiss)
    const answered = (title: string) => `${by ? `${by} answered` : 'Answered'} “${title}”`
    // answered on its copy in the space's chat: the task's chat says so, as does the copy
    const space = this.spaceOf(key, a.space)
    // a notification's button: only the card the chat still ends on, unanswered
    if (a.fromAlert && !openCards(this.chats.chat(key)).some((m) => m.question.id === qid)) return { ok: false, error: 'This card no longer waits on you.' }
    // its Dismiss, or Esc on it: closed without an answer, never a yes
    if (a.dismiss) return this.dismissCard(a, space)
    // a menu in the terminal: the keys that pick the choice
    if (qid.startsWith('menu:')) {
      await this.chats.readMenu(key, true)
      const menu = this.chats.menu(key)
      if (!menu || menuId(key, menu) !== qid) return { ok: false, error: 'The terminal prompt changed. Read the new card before answering.' }
      const keys = menuKeys(menu, a.choice, a.choices)
      if (!keys) return { ok: false, error: 'Choose one of the options on the card.' }
      // Lock this prompt across concurrent taps, and hold typed messages while its answer is checked.
      if (this.menuAnswers.has(key)) return { ok: false, error: 'Your answer is still being checked.' }
      this.menuAnswers.add(key)
      try {
        const failed = await this.pressMenu(key, keys, qid)
        if (failed) return { ok: false, error: failed }
        const said = menu.multi ? (a.choices?.length ? a.choices.map((i) => menu.choices[i]).join(', ') : menu.reject) : menu.choices[a.choice]
        this.chats.post(key, { id: `menu-answer:${Date.now()}`, who: 'you', answered: answered(menu.title), elsewhere: space ? this.chats.answeredIn(space) : undefined, text: said })
        if (space) this.answeredHere(space, key, menu.title, said ?? '')
        if (a.note) await this.agents.send(key, a.note)
      } finally {
        this.menuAnswers.delete(key)
        void this.agents.deliver(key)
      }
      // an answer in the CLI's own menu (a permission) is no go for a queued task
      this.engine.youWrote(key, { go: false })
      this.emit('chat', key)
      return { ok: true }
    }
    // Shepherdr's own choice card: the answer goes in as one chat line
    const posted = this.chats.log(key).posted.find((p) => p.question?.id === qid)
    if (posted?.question) {
      const q = posted.question
      // answered already (in the app, by typing, or an old alert's button): never a second answer
      if (q.sent !== undefined || this.chats.log(key).answers[qid] !== undefined) return { ok: false, error: 'This card is answered already.' }
      const labels = (a.choices ?? [a.choice]).map((i) => q.choices[i]?.label).filter(Boolean)
      const answer = a.other || labels.join(', ')
      q.sent = a.choice
      this.chats.answer(key, qid, a.choice, a.other, space)
      if (space) this.answeredHere(space, key, q.title, answer)
      // the answer of this card alone: the chat's other cards still wait for theirs (a message of the human's own, typed,
      // is what answers them all)
      await this.send(key, `${line.answer(by ?? this.user, q.title, answer)}${a.note ? `\n${a.note}` : ''}`, [], true, undefined, { keepAsks: true })
      this.emit('snapshot')
      return { ok: true }
    }
    // the CLI's own question tool (AskUserQuestion, request_user_input): keys in its own menu
    const open = this.chats.openQuestion(key)
    // only the question still asked, and only a part of it not answered yet: an old alert's button can't answer the next
    if (open && (qid === open.id || qid.startsWith(`${open.id}:`)) && this.chats.log(key).answers[qid] === undefined) {
      const idx = qid === open.id ? undefined : qid.slice(open.id.length + 1)
      const item = open.items[Number(idx ?? 0)]
      // noted before the keys go in: a second tap meanwhile (the app and an alert's button) is refused
      this.chats.answer(key, qid, a.choice, a.other, space)
      const keys: string[] = []
      if (a.other) keys.push(String((item?.options.length ?? 0) + 1))
      else if (item?.multiSelect) {
        for (const c of a.choices ?? [a.choice]) keys.push(String(c + 1))
        keys.push('enter')
      } else keys.push(String(a.choice + 1))
      await this.agents.keys(key, keys)
      if (a.other) {
        await this.agents.text(key, stripControl(a.other))
        await this.agents.keys(key, ['enter'])
      }
      // the last question of a form: the CLI asks to submit
      if (Number(idx ?? 0) >= open.items.length - 1 && open.items.length > 1) setTimeout(() => this.agents.keys(key, ['enter']), 600)
      const label =
        a.other ||
        (a.choices ?? [a.choice])
          .map((i) => item?.options[i]?.label)
          .filter(Boolean)
          .join(', ')
      this.chats.post(key, { id: `cli-answer:${qid}`, who: 'you', answered: answered(item?.question ?? ''), elsewhere: space ? this.chats.answeredIn(space) : undefined, text: label })
      if (space) this.answeredHere(space, key, item?.question ?? '', label)
      this.engine.youWrote(key, { go: false })
      this.emit('chat', key)
      return { ok: true }
    }
    return { ok: false }
  }

  /** something of yours came after that message: the question it asked is answered already (in words, or by a dismissal
   *  of its own, which shows as answered with no words) */
  private answeredSince(key: string, id: string) {
    const msgs = this.chats.chat(key).messages
    const at = msgs.findIndex((m) => m.id === id)
    return at >= 0 && msgs.slice(at + 1).some((m) => m.who === 'you' && (m.text || m.file || m.answered))
  }

  /** keys go into the menu the card shows: this waits until its prompt has moved on, or says it has not (the card stands
   *  as it was, so nothing was pressed) */
  private async pressMenu(key: string, keys: string[], qid: string): Promise<string | undefined> {
    await this.agents.keys(key, keys)
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 350))
      await this.agents.refresh()
      await this.chats.readMenu(key, true)
      const next = this.chats.menu(key)
      if (!next || menuId(key, next) !== qid) return
    }
    const error = 'The terminal still shows this prompt. Try again or open the terminal.'
    this.chats.post(key, { id: `menu-failed:${Date.now()}`, card: { id: `menu-failed:${Date.now()}`, text: error } })
    this.emit('chat', key)
    return error
  }

  /**
   * A card closed without an answer: its Dismiss, or Esc on it. A CLI's own prompt takes Esc, exactly as the person's Esc
   * in the terminal would, and the CLI's own words reach the agent; Shepherdr's own card says what the person declined,
   * so its agent carries on with its own judgment. Never an answer: a dismissed permission is no, a dismissed plan is no
   * approval.
   */
  private async dismissCard(a: Extract<Action, { type: 'answer' }>, space?: string): Promise<{ ok: boolean; error?: string }> {
    const key = a.chat
    const qid = a.question
    // a prompt on the CLI's own screen (a permission, a form, its question tool): Esc there, as the person would press it
    if (qid.startsWith('menu:')) {
      await this.chats.readMenu(key, true)
      const menu = this.chats.menu(key)
      if (!menu || menuId(key, menu) !== qid) return { ok: false, error: 'The terminal prompt changed. Read the new card before deciding.' }
      // a start stopped on its own screen: Esc there ends the launch, and it asks nothing yet
      if (this.chats.startMenuUp(key)) return { ok: false, error: 'This start waits on its own screen, not on a question: open the terminal to answer it.' }
      // a prompt whose choices could not be read: its keys are a guess, so Esc is not pressed into it
      if (!menu.choices.length) return { ok: false, error: 'Its prompt shows no choices to decline: open the terminal.' }
      if (this.menuAnswers.has(key)) return { ok: false, error: 'Your answer is still being checked.' }
      // a prompt it asked something at (read before Esc: its own answer clears what it said), never a menu a slash
      // command opened: that one asks the agent nothing, and Esc alone closes it
      const asked = !this.chats.commandMenuUp(key) && this.agents.status(key) === 'blocked'
      const words = asked ? dismissWords(this.agents.said(key)?.kind === 'plan' ? 'plan' : 'questions') : undefined
      this.menuAnswers.add(key)
      try {
        const failed = await this.pressMenu(key, ['escape'], qid)
        if (failed) return { ok: false, error: failed }
        // the CLI's own Esc declines it, and the person's words reach the agent too, so it carries on rather than stops
        if (words) await this.send(key, line.dismiss(this.user, menu.title, words), [], true, undefined, { keepAsks: true })
        // its keys are not in the CLI's log: the chat shows the dismissal itself (the line above shows on its own)
        else this.chats.post(key, { id: `menu-dismiss:${Date.now()}`, who: 'you', answered: `Dismissed “${menu.title}”`, elsewhere: space ? this.chats.dismissedIn(space) : undefined })
        if (space) this.answeredHere(space, key, menu.title, DISMISSED, true)
      } finally {
        this.menuAnswers.delete(key)
        void this.agents.deliver(key)
      }
      // a dismissal in the CLI's own menu is no go for a queued task either
      this.engine.youWrote(key, { go: false })
      this.emit('chat', key)
      return { ok: true }
    }
    // Shepherdr's own choice card or plan: the decline goes in as one chat line, so its agent hears it and decides
    const posted = this.chats.log(key).posted.find((p) => p.question?.id === qid)
    if (posted?.question) {
      const q = posted.question
      if (q.sent !== undefined || this.chats.log(key).answers[qid] !== undefined) return { ok: false, error: 'This card is answered already.' }
      const words = dismissWords(dismissKind(qid))
      q.sent = -1
      this.chats.answer(key, qid, -1, words, space, true)
      if (space) this.answeredHere(space, key, q.title, words, true)
      await this.send(key, line.dismiss(this.user, q.title, words), [], true, undefined, { keepAsks: true })
      this.emit('snapshot')
      return { ok: true }
    }
    // the CLI's own question tool (AskUserQuestion, request_user_input): its Esc, which declines the question
    const open = this.chats.openQuestion(key)
    if (open && (qid === open.id || qid.startsWith(`${open.id}:`))) {
      if (this.chats.log(key).answers[qid] !== undefined) return { ok: false, error: 'This card is answered already.' }
      const item = open.items[Number(qid === open.id ? 0 : qid.slice(open.id.length + 1)) ?? 0]
      // only while the CLI waits on it: a question answered in the terminal (its log lagging) must not take Esc, and the
      // card must not say Dismissed for a form that is up
      if (this.agents.status(key) !== 'blocked') return { ok: false, error: 'The CLI no longer waits on this question: read the chat again.' }
      // Esc declines the CLI's whole form, so every question of it is closed, not only the one on the card
      for (let i = 0; i < open.items.length; i++) this.chats.answer(key, open.items.length > 1 ? `${open.id}:${i}` : open.id, -1, undefined, space, true)
      await this.agents.keys(key, ['escape'])
      if (space) this.answeredHere(space, key, item?.question ?? '', DISMISSED, true)
      // its own Esc declines the question, and the person's words reach the agent too (its line shows in the chat)
      await this.send(key, line.dismiss(this.user, excerpt(item?.question ?? ''), dismissWords('questions')), [], true, undefined, { keepAsks: true })
      this.engine.youWrote(key, { go: false })
      this.emit('chat', key)
      return { ok: true }
    }
    // the agent's plain question on its needs-you card in a space's chat: no card of its own in the task's chat, so the
    // decline goes in as its dismissal, quoting the question. Once, like a reply, and only while its card still waits
    const asked = this.chats.chat(key).messages.find((m) => m.id === qid && m.who === 'agent' && m.text && !m.question)
    if (!asked) return { ok: false, error: 'This card is answered already.' }
    if (this.answeredSince(key, qid) || (space && !this.askOpen(space, key, qid))) return { ok: false, error: 'This card is answered already.' }
    if (this.replies.has(key)) return { ok: false, error: 'Your answer is still being checked.' }
    this.replies.add(key)
    try {
      await this.send(key, line.dismiss(this.user, excerpt(asked.text!), dismissWords('questions')), [], true, undefined, { keepAsks: true })
      if (space) {
        this.chats.repliedFrom(key, qid, space)
        this.answeredHere(space, key, asked.text ?? '', DISMISSED, true)
      }
    } finally {
      this.replies.delete(key)
    }
    this.emit('chat', key)
    return { ok: true }
  }

  /* ---------- voice ---------- */

  /** a Browser panel's link to a task's shared browser: here, or passed through to the machine the task is on */
  browser(task: string, out: BrowserClient): BrowserBridge {
    const peer = this.peers?.owner(task)
    if (peer) {
      const url = new URL(`${peer.rec.url}/api/browser?task=${encodeURIComponent(task)}`)
      url.protocol = url.protocol.replace('http', 'ws')
      const ws = new WebSocket(url)
      const early: string[] = []
      ws.onopen = () => early.splice(0).forEach((m) => ws.send(m))
      // frames (the big messages) are skipped for a screen that can't keep up, as on the task's own machine
      ws.onmessage = (e) => {
        const d = String(e.data)
        if (d.length < 20_000 || (out.buffered?.() ?? 0) < 2_000_000) out.send(d)
      }
      ws.onclose = () => out.close()
      return { message: (m) => (ws.readyState === WebSocket.OPEN ? ws.send(m) : early.push(m)), end: () => ws.close() }
    }
    const t = this.engine.tasks.find((x) => x.id === task)
    // a stopped task's browser stays closed until the task is talked to again
    if (!this.browsers || !t || ended(t) || t.stopped) {
      out.send(
        JSON.stringify({
          type: 'error',
          gone: true,
          message: !this.browsers ? 'The browser is not in the plugin list.' : t?.stopped ? 'The browser closed when the task was stopped.' : 'No such task here.',
        }),
      )
      out.close()
      return { message() {}, end() {} }
    }
    return this.browsers.attach(task, out)
  }

  voice(chat: string, out: { send(d: ArrayBuffer | string): void; close(): void }) {
    if (!has('voice')) {
      out.send(JSON.stringify({ type: 'error', message: 'Voice is not in the plugin list.' }))
      return { audio() {}, end() {} }
    }
    try {
      return startVoice(this.voiceTools(chat), out)
    } catch (e) {
      out.send(JSON.stringify({ type: 'error', message: (e as Error).message }))
      out.close()
      return { audio() {}, end() {} }
    }
  }

  /** Voice uses the same actions and chat views as the screen; the owner stays attached to a target. */
  voiceTools(chat: string): import('./voice.ts').VoiceTools {
    const targets = () => {
      const local = this.placeList()
        .filter((p) => !this.peers?.owner(p.chat))
        .map((p) => ({ key: p.chat, name: p.name, machine: HOST, peer: undefined as ReturnType<Machines['owner']> }))
      local.push(
        ...this.engine.tasks.flatMap((t) => ['Agent', 'Reviewer'].map((role) => ({ key: `${t.id}/${role}`, name: role === 'Agent' ? t.id : `${t.id} reviewer`, machine: HOST, peer: undefined }))),
      )
      for (const peer of this.peers?.list() ?? []) {
        local.push(...(peer.snap?.places ?? []).map((p) => ({ key: p.chat, name: this.chatName(p.chat), machine: peer.rec.machine, peer })))
        local.push(
          ...(peer.snap?.tasks ?? []).flatMap((t) =>
            ['Agent', 'Reviewer'].map((role) => ({
              key: role === 'Agent' ? (t.agent?.chat ?? `${t.id}/Agent`) : `${t.id}/Reviewer`,
              name: role === 'Agent' ? t.id : `${t.id} reviewer`,
              machine: peer.rec.machine,
              peer,
            })),
          ),
        )
      }
      return local
    }
    const resolve = (to?: string) => {
      const all = targets()
      const n = (to || chat).trim().toLowerCase()
      const found = all.filter((t) => [t.key, t.name, `${t.machine}:${t.name}`, `${t.machine}:${t.key}`].some((v) => v.toLowerCase() === n))
      if (found.length !== 1) throw new Error(found.length ? 'Several chats match; use machine:name or the full space key.' : 'No such chat. Use overview to find its full name.')
      return found[0]
    }
    const load = async (t: ReturnType<typeof resolve>) => {
      if (!t.peer) return { chat: this.chats.chat(t.key), status: this.chatStatus(t.key) }
      if (!t.peer.reachable) throw new Error(`${t.machine} is unavailable; its chat may be stale.`)
      const r = await this.peers!.fetch(t.peer, `/api/chat?chat=${encodeURIComponent(t.key)}`, { signal: AbortSignal.timeout(4000) })
      if (!r.ok) throw new Error(`${t.machine} could not read the chat.`)
      const view = (await r.json()) as { chat: Chat | null; status?: string }
      if (!view.chat || view.chat.key !== t.key || !view.status) throw new Error('The owning machine did not return this chat.')
      return { chat: view.chat, status: view.status }
    }
    return {
      name: `${resolve().machine}:${resolve().name}`,
      send: async (text, to) => {
        const t = resolve(to)
        const action: Action = { type: 'send', chat: t.key, text }
        const queuedHere = t.peer && !t.peer.reachable
        const r = (await (t.peer ? this.peers!.act(t.peer, action) : this.actLocal(action))) as { ok?: boolean; error?: string; waiting?: boolean; waitsFor?: string }
        if (r.error || r.ok === false) throw new Error(r.error ?? 'The message was refused.')
        if (!r.waiting) return 'Sent.'
        if (queuedHere) return 'Queued here while the owning machine is unavailable. It has not reached the agent yet.'
        if (r.waitsFor === 'menu') return 'It waits until the question on its screen is answered; it goes in then.'
        return r.waitsFor === 'turn' ? 'It goes in once the agent finishes this step.' : 'It goes in once the agent has started.'
      },
      read: async (to) => {
        const t = resolve(to)
        const { chat: c, status: state } = await load(t)
        return `${t.machine}:${t.name} is ${state === 'gone' ? 'not running' : state}.\n${c.messages
          .slice(-8)
          .map(
            (m) =>
              `${m.who === 'you' ? this.user : m.peer ? `${m.peer.name} (another agent)` : t.name}: ${excerpt(m.text ?? m.question?.title ?? (m.artifact ? tag('artifact', { id: m.artifact.id, title: this.snapshot().artifacts.find((a) => a.id === m.artifact!.id)?.title ?? 'deleted' }) : ''), 300)}`,
          )
          .join('\n')}`
      },
      overview: async () => {
        const s = this.snapshot()
        const places = s.places.map((p) => `${p.id} (${p.machine}:${p.name}): ${p.unreachableSince || p.connecting ? 'unavailable; last known ' : ''}${p.status}`)
        const tasks = s.tasks
          .filter((t) => !t.archived)
          .map((t) => {
            const p = s.places.find((p) => p.id === t.place)
            return `${p?.machine ?? t.place}:${t.id} ${t.name}: ${p?.unreachableSince || p?.connecting ? 'unavailable; last known ' : ''}${t.state}${statusLine(t) ? ` (${statusLine(t)})` : ''}`
          })
        return [...places, ...tasks].join('\n') || 'No tasks.'
      },
      onReply: (fn) => {
        const t = resolve()
        if (!t.peer) {
          const set = this.replyFns.get(t.key) ?? new Set()
          set.add(fn)
          this.replyFns.set(t.key, set)
          this.lastAgentMsg.set(t.key, this.chats.lastReply(t.key) ?? '')
          return () => {
            set.delete(fn)
            if (!set.size) {
              this.replyFns.delete(t.key)
              this.lastAgentMsg.delete(t.key)
            }
          }
        }
        let active = true
        let ready = false
        const seen = new Map<string, string>()
        const accept = (c: Chat) => {
          const replies = c.messages.filter((m) => m.who === 'agent' && m.text && !m.card)
          if (ready) for (const m of replies) if (seen.get(m.id) !== m.text) fn(excerpt(m.text!, 600))
          for (const m of replies) seen.set(m.id, m.text!)
          ready = true
        }
        const off = this.peers!.subscribeChat(t.peer, t.key, (c) => {
          if (active) accept(c)
        })
        void load(t)
          .then((view) => {
            if (active && !ready) accept(view.chat)
          })
          .catch(() => {})
        return () => {
          active = false
          off()
        }
      },
    }
  }

  /* ---------- the shepherdr command ---------- */

  async cli(
    args: string[],
    ctx: { chat?: string; pane?: string; cwd?: string; stdin?: string; local?: boolean; proof?: string; signal?: AbortSignal },
    /** the command's interim channel: doctor and checks say what they are doing while they work (UXD-08) */
    onStep?: (words: string) => void,
  ): Promise<{ out: string; code: number; secrets?: Record<string, string> }> {
    try {
      // the values themselves, for the shepherdr command to put in a command's environment or a file: never printed,
      // only with a worker-issued capability whose stored scope selects the secret chain
      if (args[0] === 'secret' && (args[1] === 'run' || args[1] === 'env')) {
        const owner = this.agents.secretAccess.authenticate(ctx.proof)
        if (!owner || this.agents.record(owner.chat)?.finished)
          throw new Error('Secret access needs a current agent credential. Use the owning session command; older sessions must wait for route provisioning. No unauthenticated fallback.')
        if (JSON.stringify(this.agents.secretScope(owner.chat)) !== JSON.stringify(owner.chain)) throw new Error('Secret credential scope is no longer valid.')
        return { out: '', code: 0, secrets: this.secretValues(parseArgs(args).words.slice(2), owner.chain) }
      }
      const out = await this.command(parseArgs(args), ctx, onStep)
      return { out: out.endsWith('\n') ? out : `${out}\n`, code: 0 }
    } catch (e) {
      return { out: `${(e as Error).message}\n`, code: 1 }
    }
  }

  /**
   * Who a message from another agent says it is: the name it declared, with our own name for it, its pane and the space
   * or task it works in when the declared one is one of our agents' (a herdr agent name or pane id). Nothing more is
   * looked up: it is still only what that side wrote.
   */
  private peerOf(p: FromAgent): Peer {
    // our own line already says where it runs: the pane, the space and the task it wrote
    if (p.pane || p.space || p.task) return { name: p.name, ...(p.pane ? { pane: p.pane } : {}), ...(p.space ? { space: p.space } : {}), ...(p.task ? { task: p.task } : {}) }
    const key = Object.keys(this.agents.records).find((k) => this.agents.records[k].name === p.name || this.agents.info(k)?.pane_id === p.name)
    if (!key) return { name: p.name }
    const pane = this.agents.info(key)?.pane_id
    const t = key.includes('/') ? this.engine.task(key.split('/')[0]) : undefined
    return { name: this.chatName(key), ...(pane ? { pane } : {}), ...(t ? { task: t.id, space: this.chatName(t.project) } : { space: this.chatName(key) }) }
  }

  /** the few verb helpers LiveSource itself (and its tests) still reach: implementations live in cli-commands.ts */
  parkedCount(): number {
    return this.cliCommands.parkedCount()
  }
  projectFor(p: Parsed, ctx: { chat?: string; cwd?: string }) {
    return this.cliCommands.projectFor(p, ctx)
  }
  toldFrom(ctx: { chat?: string; pane?: string }) {
    return this.cliCommands.toldFrom(ctx)
  }
  checkArtifact(html: string, data: unknown, missing: string[]) {
    return this.cliCommands.checkArtifact(html, data, missing)
  }

  /** the CLI verbs live in cli-commands.ts; this keeps every importer and the /api/cli path untouched */
  private async command(p: Parsed, ctx: { chat?: string; pane?: string; cwd?: string; stdin?: string; local?: boolean; signal?: AbortSignal }, onStep?: (words: string) => void): Promise<string> {
    return this.cliCommands.command(p, ctx, onStep)
  }

  /* ---------- secrets ---------- */

  /** a level's name, as Settings shows it: Everywhere, this machine's, a space's */
  private secretLevelName(level: string) {
    if (level === 'all') return 'Everywhere'
    if (level === placeId.machine()) return NAME
    return level.startsWith('p:') ? (this.places.nameOf(level) ?? level.split(':').slice(2).join(':')) : level.slice(2)
  }

  /** each name's value, for shepherdr secret run and env (names may come comma-separated) */
  private secretValues(words: string[], chain: string[]) {
    const names = words
      .flatMap((w) => w.split(','))
      .map((w) => w.trim())
      .filter(Boolean)
    if (!names.length) throw new Error('shepherdr secret run NAME [NAME …] -- <command>, or shepherdr secret env NAME [NAME …] [--file .env]')
    const bad = names.filter((n) => !SECRET_NAME.test(n))
    if (bad.length) throw new Error(`Not a secret's name: ${bad.join(', ')} (letters, digits and _, like GITHUB_TOKEN)`)
    const { found, missing } = this.vault.pick(names, chain)
    if (missing.length) throw new Error(`No secret ${missing.join(', ')} here. Ask the human for it: shepherdr secret ask ${missing[0]} --why "<what it is for>", then end your turn.`)
    return Object.fromEntries(Object.entries(found).map(([n, f]) => [n, f.value]))
  }

  /** delete a task (its agent, herdr space, worktree, branch, chat and record) and what this side kept of its chat */
  private async deleteTask(id: string, force: boolean) {
    const key = `${id}/Agent`
    const left = await this.engine.deleteTask(id, { force })
    rmSync(join(HOME, 'inbox', chatDir(key)), { recursive: true, force: true })
    this.replyFns.delete(key)
    this.lastAgentMsg.delete(key)
    this.emit('snapshot')
    return left
  }
}

/** how long after this machine started the way back looks first: an outage kept from before a restart, its wait long over,
 *  is asked then — not at boot, beside the agents coming up, and not ten minutes on */
export const FIRST_LOOK = 60_000

/** how long one line of another space's news may be for the main machine's home space */
const OVERVIEW_MAX = 240
/** how often what waits on you is looked at for your alert command (tellWaits): a wait is told at most this long late */
const WAIT_LOOK = 5_000
/** how long Settings → Models → Limits & usage' view is kept for the next asker, ms: one build serves every screen with the page open,
 *  and the page asks no more often than this while something changes (src/LimitsPage.tsx). Dropped at once when a
 *  setting changes or a held task comes or goes (source.ts limitsNow) */
const LIMITS_KEPT = 1_000
/** how many built Limits & usage views are kept at once, one per period a screen asked for (a phone and a desktop, say) */
const LIMITS_VIEWS = 4
/** a question the advisor will take by itself waits this much longer than advisor.after before an alert goes out anyway,
 *  so an advisor that never finishes (a run that hangs, no model that can run) cannot swallow the alert */
const ADVISOR_MARGIN = 60_000

/** how many of a coordinator's consults of the advisor may be open at once, running or waiting (shepherdr advise) */
const MAX_CONSULTS = 3
/** what the command says once a consult is taken */
const CONSULT_ASKED = 'The advisor is asked; its answer comes to you as news and shows in your chat.'
/** a consult that waits for the run before it: its card */
const CONSULT_QUEUED = 'The advisor is answering another question first; yours is next.'
/** what a coordinator is told after the advisor's words, by how the consult ended: the advice is a recommendation and the
 *  human decides, unless they said to follow the advisor; a card in its chat already shows them the same */
const CONSULT_TAIL = {
  advised:
    ' This is a recommendation, not the human’s decision: the human decides, unless they told you to follow the advisor. A card in this chat already shows it to them: tell them in a line or two what it recommends and what you would do next, or act on it only if they told you to follow the advisor. Never <no-reply> to it.',
  human: ' The question stays the human’s: the human decides. A card in this chat already tells them; say in a line or two what you make of it, and ask them. Never <no-reply> to it.',
  failed: ' A card in this chat already tells the human. Tell the human in a line what you will do without the advisor, or ask them. Never <no-reply> to it.',
}

/** how long a Ready task whose brief says it merges on its own may wait before a wake is spent on it: its agent merges
 *  as soon as it reports, so a Ready one this old was left behind (heartbeatWork) */
const SELF_MERGE_PATIENCE = 10 * 60_000

/** how a coordinator answers news the human sees as a card: the card is never the chat's last word */
const REPLY_AFTER_CARD =
  'reply after it in one or two short lines of plain words: what it means here, what comes next, and whether the human needs to know or do anything (“Letter garden is live. TG-30 starts next, nothing needed from you.”). Never <no-reply> to it.'

/** what a task holds, in words for the screen without its path: "uncommitted changes" */
/** who added a task an automation added: "the automation “Nightly”" */
const BY_AUTOMATION = 'the automation'

/** no backup is left after the harness an agent ran on: it was the last of its chain that differs from the primary, or
 *  none differs (then it ran on the primary): every model of that role ran out */
export function noneLeft(ran: Harness, primary: Harness, backups: Harness[]) {
  const i = backups.findIndex((b) => sameHarness(b, ran))
  return !backups.slice(i + 1).some((b) => !sameHarness(b, primary) && !sameHarness(b, ran))
}

const heldWords = (h: string) => /\(([^)]*)\)$/.exec(h)?.[1] ?? h

/** a stopped task's Browser item */
const STOPPED = { ready: false, hint: 'The browser closed when the task was stopped. Write to the task to start it again.' }

const HM = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

function clock(t: number) {
  return HM.format(new Date(t))
}

/** a worker's Everywhere defaults: the main machine's settings file, as it is now */
function sharedEverywhere(): Record<string, string> | null {
  const dir = process.env.SHEPHERDR_SHARED_HOME
  if (!dir) return null
  try {
    return (JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { everywhere?: Record<string, string> }).everywhere ?? null
  } catch {
    return null
  }
}
