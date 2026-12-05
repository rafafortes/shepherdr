// Settings: the app's few defaults, set at three levels: Everywhere, each machine, and each space;
// the most specific one set wins (space > machine > Everywhere > Shepherdr's own). Task agents have none of their
// own: "How tasks work" is the Settings block Shepherdr adds to the end of every new task's brief (prompts.ts
// settingsBlock), who reviews its change among them, and "Agents" is which agent, model and effort each kind of agent
// starts with. A coordinator changes either for one task, in its brief and with task add's flags (--set).
// Settings come in two groups: what agents are told (only words in their prompts) and how Shepherdr runs (the rest).
// The main machine keeps the Everywhere level; a worker for another machine (machines.ts) reads it from the main
// machine's file as it changes, and its shepherdr set for Everywhere is run there.

import { cpus, totalmem } from 'node:os'
import { NOTIFY, NOTIFY_DEFAULT, NOTIFY_KEY } from '../../shared/alerts.ts'
import { EXTRA_BACKUPS, MAX_BACKUPS } from '../../shared/chain-length.ts'
import type { SetBy } from '../../shared/brief.ts'
import { formatMinPriority, MIN_PRIORITY_KEY, parseMinPriority, type KeptEntry } from '../../shared/kept-models.ts'
import { fitToProviders, formatMaxAtOnce, type Lowered, loweredWords, type MaxEntry, parseMaxAtOnce, toHarnessPatterns } from '../../shared/model-caps.ts'
import {
  formatAdmit,
  formatOrder,
  parseAdmit,
  parseOrder,
  POLICY_ADMIT_DEFAULT,
  POLICY_ADMIT_KEY,
  POLICY_KEY,
  POLICY_MODES,
  POLICY_ORDER_DEFAULT,
  POLICY_ORDER_KEY,
  POLICY_TEST_KEY,
  POLICY_TEST_MODES,
} from '../../shared/model-policy.ts'
import { formatTiers, parseTiers, TIERS_DEFAULT, TIERS_KEY, type TierEntry } from '../../shared/model-tiers.ts'
import { NO_PICKS, orderByPicks } from '../../shared/picks.ts'
import { MAX_PRIORITY_DEFAULT, PRIORITY_LEVELS, type PriorityLevel, RAISED_LEVELS, type RaisedLevel, raisedLevelOf } from '../../shared/priority.ts'
import {
  LEVEL_ROLES,
  levelChainOf,
  levelChainTitle,
  levelKeyOf,
  levelPair,
  levelPairs,
  type LevelChainRole,
  type LevelRole,
  MAX_PRIORITY_KEY,
  OPENROUTER_LIST_KEY,
  SAME_AS_NORMAL,
} from '../../shared/priority-keys.ts'
import { PLACE_MAX } from '../../shared/space-order.ts'
import type { ChainOp, SettingRow, SettingSection, TriggerRow } from '../../shared/types.ts'
import { home, readJson, writeJson } from '../store.ts'
import { accountOf, accounts, baseKind, onAccountsReload } from './cli-accounts.ts'
import { type ByModel, byModel, CONTEXT_FILES, type ContextFiles, formatByModel, parseContextFilesByModel, parseHostRulesByModel } from './context-by-model.ts'
import { cleanFlagsLine, KINDS as FLAG_KINDS, NAMES as FLAG_NAMES, parseFlags } from './flags.ts'
import { picksOf, rememberModel } from './model-picks.ts'
import { effortFor, effortsOf, excludedModel, findModel, knowsModels, LEVELS, modelsOf, noModels, offers, SCOPE_KEYS, scopeKeyOf, scopePatterns, scopeText, setOpenRouterList } from './models.ts'
import { type Reviewer, type Said, SEVERITIES, settingsBlock, settingsLines, type Ways } from './prompts.ts'
import { CHAT_KINDS, chatKinds, chatProblem } from './readers/index.ts'
import { type EventRule, eventRules, eventsText, eventWords, nextWords, OWN_ZONE, timeRule, timeWords, validZone } from './trigger.ts'

/** every agent kind herdr can start (interactive chat requires runtime log discovery and a reader) */
const FALLBACK_KINDS = [
  'pi',
  'claude',
  'codex',
  'gemini',
  'cursor',
  'devin',
  'agy',
  'cline',
  'omp',
  'mastracode',
  'opencode',
  'copilot',
  'kimi',
  'kiro',
  'droid',
  'amp',
  'grok',
  'hermes',
  'kilo',
  'qodercli',
  'qwen',
  'letta',
  'maki',
  'muse',
]

function herdrKinds(): string[] {
  try {
    const r = Bun.spawnSync(['herdr', 'agent', 'start', '--help'], { stdout: 'pipe', stderr: 'pipe', timeout: 3000 })
    const m = `${r.stdout}${r.stderr}`.match(/possible values: ([^\]]+)\]/)
    const kinds = m?.[1]
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean)
    if (kinds?.length) return kinds
  } catch {
    /* herdr not on PATH */
  }
  return FALLBACK_KINDS
}

// GitHub Copilot by its full name, not to be taken for the Copilot mode
const NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  pi: 'pi',
  opencode: 'OpenCode',
  qodercli: 'Qoder',
  agy: 'Antigravity',
  omp: 'Oh My Pi',
  mastracode: 'Mastra Code',
  copilot: 'GitHub Copilot',
}
const nameOf = (kind: string) => accountOf(kind)?.label ?? NAMES[kind] ?? kind[0].toUpperCase() + kind.slice(1)
const KINDS = herdrKinds()
// chat-readable kinds first, then the rest as herdr lists them
const BASE_ORDER = [...CHAT_KINDS, ...KINDS.filter((k) => !CHAT_KINDS.includes(k))].filter((k) => KINDS.includes(k))
const BASE_CHAT_CLIS = BASE_ORDER.filter((k) => CHAT_KINDS.includes(k)).map(nameOf)
const BASE_REVIEWERS = ['Codex', 'Claude Code', 'pi', 'OpenCode', 'Antigravity']

function withAfterClaude(list: string[], after: string, extra: string[]): string[] {
  const i = list.indexOf(after)
  return i >= 0 ? [...list.slice(0, i + 1), ...extra, ...list.slice(i + 1)] : [...list, ...extra]
}

export const CLIS: string[] = []
export const CHAT_CLIS: string[] = []
export const KIND: Record<string, string> = {}
export const CLI_NAME: Record<string, string> = {}

/** a CLI by its name, configured account id/label, or its herdr kind, any case ("Codex", "codex"): its kind */
export function kindOf(cli: string): string | undefined {
  const list = accounts()
  const c = cli.trim().toLowerCase()
  if (!c) return undefined
  const acc = list.find((a) => a.id === c || a.label.toLowerCase() === c)
  if (acc) return acc.id
  return BASE_ORDER.find((k) => k === c || nameOf(k).toLowerCase() === c)
}

/** the effort words a setting may hold: each CLI and model takes its own few of them (models.ts), the rest becoming the
 *  nearest it has */
export const EFFORTS = ['default', ...LEVELS]

/** which instruction files a task's agent reads (tasks.contextFiles): every one its CLI finds, the worktree's own and the CLI's
 *  user-level ones, or the worktree's own alone (context-by-model.ts, context-files.ts) */
export { CONTEXT_FILES, type ContextFiles, effortFor }

/** the CLIs a brief's Review line may suggest for a task's review */
export const REVIEWERS: string[] = []

/** Autopilot's heartbeat (Settings → Autopilot): its trigger, a time rule as kept ('off': none) and the news that
 *  wakes it at once, and the time zone of every time rule */
export interface Heartbeat {
  time: string
  on: EventRule[]
  zone: string
}

/** Autopilot's heartbeat by default: every 30 minutes, all day */
export const HEARTBEAT_RULE = timeRule('FREQ=MINUTELY;INTERVAL=30')

/** the heartbeat's few ready-made rules in Settings; anything else, the coordinator writes */
export const HEARTBEAT_PRESETS = [
  { label: '15 min', value: timeRule('FREQ=MINUTELY;INTERVAL=15') },
  { label: '30 min', value: HEARTBEAT_RULE },
  { label: '1 hour', value: timeRule('FREQ=HOURLY') },
  { label: 'Workdays', value: timeRule('FREQ=MINUTELY;INTERVAL=30;BYHOUR=8,9,10,11,12,13,14,15,16,17;BYDAY=MO,TU,WE,TH,FR') },
]

/** the news that wakes a coordinator on Autopilot at once, ready-made: all of it, or none (it waits for the heartbeat) */
const NEWS_PRESETS = [
  { label: 'All news', value: 'all news' },
  { label: 'None: it waits', value: 'none' },
]

/** the agents Settings picks a CLI, model and effort for */
type Role = 'task' | 'coordinator' | 'reviewer' | 'backup'

/** where a CLI, its model and its effort are set: a role's own three; each agent backup's own three (Agents → Tasks or
 *  Coordinators → Backups, the tasks' backup on task.fallback and the coordinators' on coordinator.fallback), so that each
 *  starts on a model its own CLI has; or a backup reviewer's (How tasks work → Reviewer → Backups), its own three so that
 *  neither reviewer replaces the other */
type Pair = { cli: string; model: string; effort: string }

/**
 * Each role's backups, in order: a chain. Backup 1 is the pair the role always had (task.fallback, coordinator.fallback,
 * reviewer.fallback, advisor.fallback and theirs); the 2nd to the 10th have three keys each, `<role>.fallback<n>`,
 * `<role>.fallback<n>Model` and `<role>.fallback<n>Effort`, off until the human adds one. One that is off is skipped. The
 * next one takes over where the one before it can't go on either (engine.ts cantGoOn, source.ts coordinatorCantGoOn,
 * the brief's Reviewer line, source.ts advise); the way back still asks the primary alone (return.ts).
 */
export { MAX_BACKUPS }
export type Chain = 'task' | 'coordinator' | 'reviewer' | 'advisor'
const CHAINS: Chain[] = ['task', 'coordinator', 'reviewer', 'advisor']
const EXTRA = EXTRA_BACKUPS
type ExtraName = `${Chain}${(typeof EXTRA)[number]}`
const FIRST_BACKUP = { task: 'backup', coordinator: 'coordinatorBackup', reviewer: 'reviewBackup', advisor: 'advisorBackup' } as const
const extraPair = (c: Chain, n: number): Pair => ({ cli: `${c}.fallback${n}`, model: `${c}.fallback${n}Model`, effort: `${c}.fallback${n}Effort` })

/** a place in a priority level's chain (shared/priority-keys.ts): `task.high.0` is its primary, `task.high.1` to `.10` its
 *  backups (Backup 1, then the extra ones the chain's length says) */
type LevelPairName = `${LevelRole}.${RaisedLevel}.${0 | 1 | (typeof EXTRA)[number]}`
const levelPairName = (role: LevelRole, level: RaisedLevel, n: number) => `${role}.${level}.${n}` as LevelPairName

type PairName = Role | 'reviewBackup' | 'coordinatorBackup' | 'advisor' | 'advisorBackup' | ExtraName | LevelPairName
const PAIRS: Record<PairName, Pair> = {
  ...(Object.fromEntries(CHAINS.flatMap((c) => EXTRA.map((n) => [`${c}${n}`, extraPair(c, n)]))) as Record<ExtraName, Pair>),
  // the levels' chains: each takes the CLI its own agent key names, so a model is checked like any other pair's
  ...(Object.fromEntries(LEVEL_ROLES.flatMap((role) => RAISED_LEVELS.flatMap((level) => levelPairs(role, level).map((pair, n) => [levelPairName(role, level, n), pair])))) as Record<
    LevelPairName,
    Pair
  >),
  task: { cli: 'task.agent', model: 'task.model', effort: 'task.effort' },
  coordinator: { cli: 'coordinator.agent', model: 'coordinator.model', effort: 'coordinator.effort' },
  reviewer: { cli: 'reviewer.agent', model: 'reviewer.model', effort: 'reviewer.effort' },
  backup: { cli: 'task.fallback', model: 'backup.model', effort: 'backup.effort' },
  coordinatorBackup: { cli: 'coordinator.fallback', model: 'coordinator.fallbackModel', effort: 'coordinator.fallbackEffort' },
  reviewBackup: { cli: 'reviewer.fallback', model: 'reviewer.fallbackModel', effort: 'reviewer.fallbackEffort' },
  advisor: { cli: 'advisor.agent', model: 'advisor.model', effort: 'advisor.effort' },
  advisorBackup: { cli: 'advisor.fallback', model: 'advisor.fallbackModel', effort: 'advisor.fallbackEffort' },
}

/** a chain's pairs, Backup 1 first */
export const chainNames = (c: Chain): PairName[] => [FIRST_BACKUP[c], ...EXTRA.map((n) => `${c}${n}` as ExtraName)]
/** a chain's pairs with their keys, Backup 1 first */
export const chainPairs = (c: Chain) => chainNames(c).map((name) => ({ name, ...PAIRS[name] }))
/** a chain the Settings matrix edits: a role's own (`task`), or a priority level's for a role (`task.high`) */
export type ChainRole = Chain | LevelChainRole
/** whether a name is one of the chains above */
export const isChainRole = (c: string): c is ChainRole => (CHAINS as string[]).includes(c) || !!levelChainOf(c)
/** a chain's pairs as the Settings matrix has them: its primary first, then its backups, Backup 1 first */
export function rolePairs(c: ChainRole): { name: PairName; cli: string; model: string; effort: string }[] {
  const level = levelChainOf(c)
  if (level) return levelPairs(level.role, level.level).map((p, n) => ({ name: levelPairName(level.role, level.level, n), ...p }))
  return [{ name: c as PairName, ...PAIRS[c as Chain] }, ...chainPairs(c as Chain)]
}
const chainKeys = (c: Chain) => chainNames(c).map((n) => PAIRS[n].cli)
/** every key of a role's chain, Primary first: each position's CLI, model and effort */
export const roleKeys = (c: ChainRole): string[] => rolePairs(c).flatMap((p) => [p.cli, p.model, p.effort])
/** a setting the one-at-a-time setting action handles on its own (a task ID prefix, a space's base branch, a plugin's switch
 *  (plugin. is PLUGIN_KEY in plugins.ts), a HEARTBEAT.md file, a space's queue place): a batch of settings (settings-at)
 *  leaves these to it */
export const ownAction = (key: string) => key.startsWith('taskIds.') || key.startsWith('plugin.') || key === 'space.base' || key === 'heartbeat.md' || key === 'space.priority'
/** the backup reviewers' CLI keys: off, or one of the CLIs Shepherdr runs headless */
const REVIEWER_BACKUP_KEYS = chainKeys('reviewer')
/** the advisor's CLI keys, its backups' too: off (no advisor), or one of the CLIs Shepherdr runs headless */
const ADVISOR_CLI_KEYS = ['advisor.agent', ...chainKeys('advisor')]
/** a backup's CLI key, of any chain: off, or a CLI kept by its name */
const isBackupCli = (key: string) => isFallback(key) || REVIEWER_BACKUP_KEYS.includes(key) || ADVISOR_CLI_KEYS.includes(key)
/** how long a question waits for the human before it goes to the advisor by itself (advisor.after) */
export const ADVISOR_AFTER = ['off', '1 min', '2 min', '5 min', '10 min', '30 min']
/** how long a wait stays open before the alert command is told of it (alerts.after) */
export const ALERT_AFTER = ['10 s', '30 s', '1 min', '2 min', '5 min']

/** the key a backup pair key is read from while it is at default: the coordinators' backup has its own model and effort,
 *  and follows the tasks' pair until the human sets one, so every configuration in use keeps its meaning */
const FOLLOWS: Record<string, string> = { 'coordinator.fallbackModel': 'backup.model', 'coordinator.fallbackEffort': 'backup.effort' }
/** an explicit CLI-default written by a chain move: plain default still follows the tasks' backup at Coordinator → Backup 1 */
const OWN_DEFAULT = 'own default'

/** a pair's model (or effort) as it is read: its own, or the key it follows while it is at default (FOLLOWS) */
const pairValue = (get: (key: string) => string, pair: Pair, what: 'model' | 'effort'): string => {
  const own = get(pair[what])
  if (own === OWN_DEFAULT) return 'default'
  const up = FOLLOWS[pair[what]]
  return up && own.trim().toLowerCase() === 'default' ? get(up) : own
}

/** the pair a model or effort key belongs to, and which of the two it is */
const pairOfKey = (key: string): { pair: Pair; what: 'model' | 'effort' } | undefined => {
  for (const pair of Object.values(PAIRS)) {
    if (pair.model === key) return { pair, what: 'model' }
    if (pair.effort === key) return { pair, what: 'effort' }
  }
  return undefined
}

/** the CLI keys of the tasks' and the coordinators' backups, every one of their chains: chat CLIs, as the agents they
 *  take over from */
const FALLBACKS: string[] = (['task', 'coordinator'] as const).flatMap((c) => [`${c}.fallback`, ...EXTRA.map((n) => `${c}.fallback${n}`)])
const isFallback = (key: string) => FALLBACKS.includes(key)

/** the CLIs backup agents start on, by these settings: the tasks' backups first, then the coordinators', each once */
export function fallbackKinds(get: (key: string) => string): string[] {
  return [...new Set(FALLBACKS.map((k) => kindOf(get(k))).filter((k): k is string => !!k))]
}

/** a count or a threshold: any number from min to max (step 1: whole numbers), kept with its unit ("7 days", "80%");
 *  off: it may be off too ("off"), zero: 0 is off. A limit (`limit`) is three choices, never one number: no cap (off, which
 *  is unlimited), blocked (0: none starts, and the number 0 is kept as such), or a limit of 1 to max */
export interface Num {
  min: number
  max: number
  step?: number
  /** the unit after the number, plural and singular ("days", "day"); none: a bare number */
  unit?: string
  one?: string
  off?: boolean
  zero?: boolean
  limit?: boolean
}

type Row = {
  label: string
  key: string
  value: string
  options?: string[]
  ordered?: boolean
  ids?: Record<string, string>
  text?: boolean
  multiline?: boolean
  fixed?: boolean
  group?: string
  sub?: string
  num?: Num
  hint?: string
  warn?: string
  chain?: SettingRow['chain'] /** levels this row alone may be set at, narrower than its section's (a space's own order) */
  levels?: LevelKind[]
}

/** the small heading of a role's backups, under the role's own rows: its chain sits in a sub-block of that name */
const BACKUPS = 'Backups'
/** the button that adds the next backup of a chain (src/Settings.tsx) */
const ADD = 'Add a backup'

/** a role's chain of backups, under its own rows (group): Backup 1 first (the rows as given, the CLI first), then the 2nd
 *  to the 10th, each with its Model and Effort. Every row is in the role's Backups sub-block; the 2nd to the 10th show once
 *  they are on, and the screen adds the next one with the button at the sub-block's end (src/Settings.tsx) */
const chainRows = (c: Chain, group: string, first: Row[], clis: readonly string[]): Row[] => [
  ...first.map((r, i) => ({ ...r, group, sub: BACKUPS, chain: { of: c, n: 1, ...(i === 0 ? { cli: true as const, add: ADD } : {}) } })),
  ...EXTRA.flatMap((n) => {
    const p = extraPair(c, n)
    return [
      { group, sub: BACKUPS, label: `Backup ${n}`, key: p.cli, value: 'off', options: ['off', ...clis], hint: 'Off takes it out.', chain: { of: c, n, cli: true as const, add: ADD } },
      { group, sub: BACKUPS, label: `Backup ${n} model`, key: p.model, value: 'default', text: true, chain: { of: c, n } },
      { group, sub: BACKUPS, label: `Backup ${n} effort`, key: p.effort, value: 'default', options: [...EFFORTS], chain: { of: c, n } },
    ]
  }),
]
/** the levels a section's defaults may be set at (all three when none): a machine's capacity has no space level;
 *  alerts and voice are one for all */
type Section = {
  name: string
  about?: string
  rows: Row[]
  levels?: LevelKind[]
  told?: boolean
  prompt?: boolean
  /** its page is drawn from the models matrix (models-matrix.ts), on demand: the snapshot carries none of its rows (sections()).
   *  Its keys are Settings like any other (set, show, validation, defaults, the docs) and are written through the same
   *  `setting` action; only the plain page of rows, rebuilt for every level at every snapshot, is left out */
  matrix?: boolean
}

/** when this machine's tasks may start, and when its coordinator hears that the machine struggles (health.ts) */
export interface MachineLimits {
  /** tasks at work at once */
  max: number | null
  /** new tasks wait while the 1-minute load is over this many times the cores, or this much memory is in use (%);
   *  none: not limited by load */
  startLoad: number | null
  /** new tasks wait while some task waited for a CPU more than this share of the last minute (%, Linux PSI); none: off */
  startPressure: number | null
  /** new tasks wait while some task waited for memory, or for I/O, more than this share of the last minute (%, Linux
   *  PSI); none: off */
  startMemoryPressure: number | null
  startIoPressure: number | null
  /** minutes between two starts Shepherdr makes by itself (held tasks, the way back); none: as many as there's room for */
  startEvery: number | null
  startMemory: number | null
  /** new tasks wait while swap in use is over this share of it (%, Linux): memory short enough for the kernel to swap;
   *  none: off, as a machine without swap shows nothing */
  startSwap: number | null
  /** the coordinator is told when the load stays over this many times the cores for 2 minutes, memory or a disk is
   *  fuller than this (%), or herdr stops answering; null: that one is off */
  alertLoad: number | null
  alertMemory: number | null
  alertDisk: number | null
  alertHerdr: boolean
}

const CORES: Num = { min: 0.1, max: 20, step: 0.05, unit: '× cores' }
const PCT: Num = { min: 1, max: 100, unit: '%' }

const agentRows = (group: string, role: string, cli: string[], model: string, effort: string): Row[] => [
  { group, label: 'Agent', key: `${role}.agent`, value: cli[0], options: cli },
  { group, label: 'Model', key: `${role}.model`, value: model, text: true },
  { group, label: 'Effort', key: `${role}.effort`, value: effort, options: [...EFFORTS] },
]

/** the Settings page of Autopilot's heartbeat */
/** the Settings section of the quota reads and the warning share: drawn on Settings → Models, not as a page */
export const QUOTAS = 'Quotas'
/** the Settings section of the quota switch: the share at which new starts leave a provider, and what happens when no entry of
 *  a chain can start for it. Set at Everywhere, a machine or a space; drawn on Settings → Models → Limits & usage, not as a page */
export const QUOTA_SWITCH = 'Quota switching'
export const AUTOPILOT = 'Autopilot'
/** the Settings section of the lists of available models, one per chat CLI (OpenCode has a section of its own) */
const AVAILABLE = 'Available models'
/** the hint of one CLI's `<cli>.models` row */
const availableHint = (cli: string, example: string) =>
  `The ${cli} models the menus offer, and the only ones a task, a coordinator, a reviewer or an advisor starts on: glob patterns on provider/model or on the model alone, any case, comma or space separated: ${example}. all (or empty): every model ${cli} lists. none: no model at all, ${cli}'s own default included, so no new agent starts on ${cli} and it leaves the pickers, the Summary and Limits (write it on its own). A model left out stays usable by id and shows where it is set, runs or has a cap, but nothing new starts on it (a task goes to the next model of its chain, or waits), and a run on it goes on. Patterns that match no model keep every model on offer, and Models → Summary says so.`

/** settings from before review was on or off and waiting for GitHub's checks a way to merge: as they are now */
function upgrade(v: Values): Values {
  const out = { ...v }
  // the heartbeat's interval and quiet hours, from before its trigger: one time rule (heartbeats() made it, with what
  // the levels above set)
  if (out['heartbeat.every'] || out['heartbeat.quiet']) {
    const rule = fromEvery(out['heartbeat.every'] ?? '30 min', out['heartbeat.quiet'] ?? 'off')
    if (rule) out['heartbeat.when'] ??= rule
    delete out['heartbeat.every']
    delete out['heartbeat.quiet']
  }
  if (/^[1-9]\d* rounds?$/.test(out['brief.review'] ?? '')) out['brief.review'] = 'on'
  if (out['brief.waitChecks'] === 'on' && out['brief.merge'] !== 'ask me first') out['brief.merge'] = 'after GitHub checks'
  // when the primary is back: on was its only other value before going back by itself came, and it meant tell me
  if (out['backup.watchReturn'] === 'on') out['backup.watchReturn'] = 'tell me'
  if (out['models.maxAtOnce'] !== undefined) out['models.maxAtOnce'] = fitCaps(out['models.maxAtOnce']).text
  return out
}

/** the format of models.maxAtOnce's words: 2 is the harness keys (pi.spark=2, claude/claude-opus-5-5=1); a file with none is 1 */
export const CAPS_FORMAT = 2

/** models.maxAtOnce as it is kept: old provider names in the harness form (toHarnessPatterns, with the lists models.ts has),
 *  and a model's own limit fitted to its provider's (fitToProviders). `converted`: the words changed; `lowered`: the limits
 *  lowered. Text that can't be read is kept as written */
export function fitCaps(text: string): { text: string; converted: boolean; lowered: Lowered[] } {
  const cap = parseMaxAtOnce(text)
  if (!cap.ok) return { text, converted: false, lowered: [] }
  const harness = toHarnessPatterns(cap.entries, offers)
  const fit = fitToProviders(harness)
  return { text: formatMaxAtOnce(fit.entries) || 'off', converted: formatMaxAtOnce(harness) !== formatMaxAtOnce(cap.entries), lowered: fit.lowered }
}

/** values kept under their old words: read as today's */
const OLD_VALUES: Record<string, Record<string, string>> = { 'brief.merge': { 'by itself': 'on its own', 'after your yes': 'ask me first' } }

/**
 * Settings whose value is handed to a shell: alerts.command and alerts.doneCommand (wait-alerts.ts), merge.gate and
 * merge.preflight (engine.ts). A write of one that comes through the screen needs the page's own per-boot capability (source.act);
 * the shepherdr command writes settings directly, for the operator, and keeps working (SEC-04). Kept here beside the
 * rows so the gate and the rows' hints cannot drift apart.
 */
export const EXECUTABLE_KEYS: ReadonlySet<string> = new Set(['alerts.command', 'alerts.doneCommand', 'merge.gate', 'merge.preflight'])

const BASE_QUOTA_ROWS: Row[] = [
  { label: 'Claude Code', key: 'quota.claude', value: 'on', options: ['on', 'off'], hint: "Claude Code's own /usage, read in a sealed run that changes nothing (needs bubblewrap). Off: no read." },
  {
    label: 'Command Code',
    key: 'quota.commandcode',
    value: 'on',
    options: ['on', 'off'],
    hint: "Command Code's own account API, with the key COMMANDCODE_API_KEY from Secrets. Off, or no key: no read.",
  },
  {
    label: 'OpenCode Go (estimate)',
    key: 'quota.opencodeGo',
    value: 'on',
    options: ['on', 'off'],
    hint: "Not read from OpenCode: an estimate from Shepherdr's own ledger, with the lowest limit its run-outs show. Off: no estimate.",
  },
  {
    label: 'Warn when a provider is at',
    key: 'quota.alertAt',
    value: '80%',
    num: { min: 50, max: 95, unit: '%', off: true },
    hint: 'Once a window of a provider reaches this share of its quota, one alert; again once it has refilled. Off: only a run-out alerts.',
  },
]

/** the rows of one level's chain for a role (Settings → Models → Priority): the primary's agent (Same as Normal until a CLI is picked),
 *  model and effort, then its backups (as many as every chain holds), each with its own model and effort. Nothing of it is read while the agent is
 *  Same as Normal: the level's tasks run on Normal's chain, backups included */
const levelRows = (role: LevelRole, level: RaisedLevel, clis: readonly string[]): Row[] => {
  const group = levelChainTitle({ role, level })
  const who = role === 'task' ? "a task's agent" : "a task's reviewer"
  const [primary, ...backups] = levelPairs(role, level)
  return [
    {
      group,
      label: 'Agent',
      key: primary.cli,
      value: SAME_AS_NORMAL,
      options: [SAME_AS_NORMAL, ...clis],
      hint: `Same as Normal: ${level} sets no chain, so ${who} runs as it does at Normal, backups included, and the rows below are ignored. A CLI: ${level} tasks use this chain, its own backups only, never Normal's.`,
    },
    { group, label: 'Model', key: primary.model, value: 'default', text: true },
    { group, label: 'Effort', key: primary.effort, value: 'default', options: [...EFFORTS] },
    ...backups.flatMap((pair, i): Row[] => {
      const n = i + 1
      const name = n === 1 ? 'Backup' : `Backup ${n}`
      return [
        {
          group,
          sub: BACKUPS,
          label: name,
          key: pair.cli,
          value: 'off',
          options: ['off', ...clis],
          ...(n === 1 ? { hint: 'Off takes it out. Each backup takes over where the one before it cannot go on.' } : {}),
        },
        { group, sub: BACKUPS, label: `${name} model`, key: pair.model, value: 'default', text: true },
        { group, sub: BACKUPS, label: `${name} effort`, key: pair.effort, value: 'default', options: [...EFFORTS] },
      ]
    }),
  ]
}

export const CATALOG: Section[] = [
  {
    name: 'Private instructions',
    prompt: true,
    about:
      'Personal rules kept outside your repos. Each role follows space → machine → Everywhere; an empty value means no private rules. Adds to team rules; explicit human instructions win. New starts or restarts only. No secrets here.',
    rows: [
      { label: 'Coordinators', key: 'coordinator.instructions', value: '', multiline: true },
      { label: 'Task agents', key: 'task.instructions', value: '', multiline: true },
      { label: 'Reviewers', key: 'reviewer.instructions', value: '', multiline: true },
    ],
  },
  {
    // what Shepherdr adds to the end of every new task's brief
    name: 'How tasks work',
    told: true,
    about: "Each new task's brief ends with these in its Settings block, each as the line shown. To change one for a single task, tell its coordinator.",
    rows: [
      // on: the brief's Review line asks the task's agent for a fresh-eyes review before it merges
      { label: 'Review', key: 'brief.review', value: 'on', options: ['on', 'off'] },
      // the reviewer tags each finding; the agent fixes those at or above this one and reviews again, at most so many
      // rounds, each counted by the agent (shepherdr review) and never more by its own word: its coordinator may add one
      // (engine.reviewMore). What counts as which is the skill's and the reviewer's judgment
      { label: 'Must fix', key: 'review.mustFix', value: 'major', options: [...SEVERITIES] },
      { label: 'Review rounds', key: 'review.rounds', value: '3 rounds', num: { min: 1, max: 10, unit: 'rounds', one: 'round' } },
      // on its own: once its own quick checks pass, waiting only for the checks GitHub's base requires; GitHub's
      // other checks still run (pull request, main), and main's going red is told to its coordinator (watchMain).
      // After GitHub checks: shepherdr merge waits for all of them
      { label: 'Merge', key: 'brief.merge', value: 'on its own', options: ['on its own', 'after GitHub checks', 'ask me first'] },
      // a command of the space's own, run in the task's worktree after its rebase and before it goes into main
      // (engine.gate): exit 0 lets it in, anything else stops it. Never a git hook: a hook refusing an update leaves
      // what it would write in the space's checkout, which may be a live service's folder
      {
        label: 'Merge gate',
        key: 'merge.gate',
        value: 'off',
        text: true,
        hint: "A command run in the task's worktree after its rebase, before its change goes into its base (here, or through its pull request): exit 0 lets it in, with its last line in the merge commit; anything else stops the merge, with its output, and the base stays as it was. Off: none. Web writes of a command here need this page's own proof; shepherdr set still works from a local terminal.",
      },
      // a cheap command run before the gate (engine.preflight): where the gate is a full check of minutes, this says in
      // seconds whether a change can possibly pass it. It never lets anything in: only a gate run does
      {
        label: 'Merge pre-flight',
        key: 'merge.preflight',
        value: 'off',
        text: true,
        hint: "With a merge gate: a cheap command (seconds to a minute) that says whether a change can possibly pass the gate, such as a lint or a static check. It runs in the task's worktree on its branch as it is when a merge is asked for, before the merge takes its place in line: exit 0 lets it queue, anything else (or 5 minutes without an end) refuses the merge at once, with the end of its output, and the task keeps no place in line. When a merge train forms it also runs on the stack, and a car whose change fails it goes to its own gate instead. It gets SHEPHERDR_TASK and SHEPHERDR_BASE as the gate does, plus SHEPHERDR_PREFLIGHT=1, and never replaces the gate. Off: none. Web writes of a command here need this page's own proof; shepherdr set still works from a local terminal.",
      },
      // with a merge gate, the first merges in line go in together on one gate run (engine.train)
      {
        label: 'Merge train',
        key: 'merge.train',
        value: 'off',
        options: ['off', '2', '3', '4', '5', '6', '7', '8'],
        hint: "With a merge gate, for merges made here (not through a pull request): when several merges wait in line, the first ones, up to this many, go in together on one gate run, each as its own commit with the gate's line. One that conflicts with those before it waits for its own turn. A refusal is searched by halves: the first half goes on its own gate run, the rest follow, so the merges that are fine still go in together and only the one whose change fails is told. Off: one at a time.",
      },
      // only words in the brief's Reviewer line: the task's agent has its change reviewed however it sees fit
      ...agentRows('Reviewer', 'reviewer', ['Codex', 'Claude Code', 'pi', 'OpenCode', 'Antigravity'], 'default', 'default'),
      // a reviewer that cannot run at all (out of allowance, signed out, its model is gone) leaves its task's agent
      // stuck at that step: a backup reviewer, named in the same Reviewer line, reviews instead. Off until the human
      // sets one: with it off the line reads exactly as it always has. More of them review in turn, each where the one
      // before it cannot run
      ...chainRows(
        'reviewer',
        'Reviewer',
        [
          { label: 'Backup', key: 'reviewer.fallback', value: 'off', options: ['off', ...BASE_REVIEWERS] },
          { label: 'Backup model', key: 'reviewer.fallbackModel', value: 'default', text: true },
          { label: 'Backup effort', key: 'reviewer.fallbackEffort', value: 'default', options: [...EFFORTS] },
        ],
        BASE_REVIEWERS,
      ),
    ],
  },
  {
    // which agent (CLI), model and effort each kind of agent starts with, and each role's backups under it
    name: 'Agents',
    about:
      "What each kind of agent starts with. Default is the agent's own model or effort. Each role's backups sit under its own rows: a backup takes over when an agent can't go on, the same CLI again on its backup's model and effort (keeping its session), or another CLI taking over. Each backup has its own model and effort; the coordinators' backup follows the tasks' one until you set its own. When the primary is back applies to every backup. Chat choices need a chat log reader; other installed CLIs cannot show replies here. Headless review is separate.",
    rows: [
      ...agentRows('Tasks', 'task', [...BASE_CHAT_CLIS], 'default', 'default'),
      // extra launch flags for each CLI's task agents (SHEP-266): one row per CLI, checked against its own --help
      // when saved. A task's own --flags (or --set flags=) replaces the row's value for that task alone.
      ...FLAG_KINDS.map((kind) => ({
        group: 'Tasks',
        label: `${FLAG_NAMES[kind]} flags`,
        key: `tasks.${kind}_flags`,
        value: '',
        text: true,
        hint: `Extra flags for ${FLAG_NAMES[kind]} when it runs a task, as you'd type them (e.g. ${kind === 'claude' ? '--advisor opus' : '--search'}): only flags that CLI really has, none Shepherdr sets itself. A task can set its own. Empty: the level above's; "none": no extra flags.`,
      })),
      // which instruction files (AGENTS.md, CLAUDE.md) a task's agent reads, and the digest of the host's rules that may
      // stand in for the folders above its worktree (context-files.ts, agents.ts); each also by the model the agent starts on
      // (context-by-model.ts)
      {
        group: 'Tasks',
        label: 'Instruction files',
        key: 'tasks.contextFiles',
        value: 'all',
        options: [...CONTEXT_FILES],
        hint: "Which AGENTS.md and CLAUDE.md files a task's agent reads. All: every one its CLI finds, the worktree's own and those of the folders above it (your home folder's included). Worktree: the worktree's own, its CLI's user-level instructions (Claude Code's user memory, pi's agent-directory file) and Shepherdr's task instructions, and nothing from the folders above. Project: the worktree's own and Shepherdr's task instructions only, with no user-level instructions either. Claude Code and pi only: Codex and Antigravity never read above the repository, and OpenCode reads up to your home folder and has no way to stop it. Used at the next start or restart.",
      },
      {
        group: 'Tasks',
        label: 'Instruction files by model',
        key: 'tasks.contextFilesByModel',
        value: '',
        text: true,
        hint: "Instruction files for some models, as pattern=level: pi.spark/inkling-2-mini-tf-v3=project, claude=worktree. A pattern is a provider (pi.spark, claude) or one model, written as in Max at once per model; a model beats its provider. The model a task's agent starts on picks the level, so a backup on another model gets that model's. A model with no entry uses Instruction files. Empty or off: none.",
      },
      {
        group: 'Tasks',
        label: 'Host rules file',
        key: 'tasks.hostRules',
        value: '',
        text: true,
        hint: 'With Worktree or Project: the absolute path of a text file, read at each start, whose text is added to the instructions of a task agent on Claude Code or pi: a short digest of your own rules to stand in for the folders above its worktree. Empty or "none": nothing is added. A file that is missing or can\'t be read is logged and skipped.',
      },
      {
        group: 'Tasks',
        label: 'Host rules file by model',
        key: 'tasks.hostRulesByModel',
        value: '',
        text: true,
        hint: "A host rules file for some models, as pattern=path: pi.spark/inkling-2-mini-tf-v3=/home/you/task-safety-rules.md, claude=none (none: no file for them). A path has no comma in it. Patterns as in Instruction files by model: the model a task's agent starts on picks the file, so a backup on another model gets that model's; a model beats its provider, and a model with no entry uses Host rules file. Empty or off: none.",
      },
      // a backup takes over where a task's or a coordinator's agent can't go on (engine.ts cantGoOn, source.ts
      // cannotGoOn): the same CLI again on the backup's model and effort, keeping its session, or another CLI taking over
      // each takes over in turn: the 2nd where the 1st can't go on either, and so on
      ...chainRows(
        'task',
        'Tasks',
        [
          { label: 'Backup', key: 'task.fallback', value: 'Codex', options: ['off', ...BASE_CHAT_CLIS] },
          { label: 'Backup model', key: 'backup.model', value: 'default', text: true },
          { label: 'Backup effort', key: 'backup.effort', value: 'default', options: [...EFFORTS] },
        ],
        BASE_CHAT_CLIS,
      ),
      ...agentRows('Coordinators', 'coordinator', [...BASE_CHAT_CLIS], 'default', 'default'),
      // the coordinators' own pair, so that it can be on another CLI than the tasks' one and on a model that CLI has
      ...chainRows(
        'coordinator',
        'Coordinators',
        [
          { label: 'Backup', key: 'coordinator.fallback', value: 'off', options: ['off', ...BASE_CHAT_CLIS] },
          { label: 'Backup model', key: 'coordinator.fallbackModel', value: 'default', text: true, hint: "While default: the tasks' backup's." },
          { label: 'Backup effort', key: 'coordinator.fallbackEffort', value: 'default', options: [...EFFORTS], hint: "While default: the tasks' backup's." },
        ],
        BASE_CHAT_CLIS,
      ),
      // the highest priority a coordinator may give a task by itself (cli-commands.ts: task priority, task add --priority, for a
      // coordinator's chat only; the human is never limited). The human's alone to set, like the models of a priority
      {
        group: 'Coordinators',
        label: 'Highest priority it may set',
        key: MAX_PRIORITY_KEY,
        value: MAX_PRIORITY_DEFAULT,
        options: [...PRIORITY_LEVELS].reverse(),
        hint: "The highest priority a coordinator may give a task by itself, with shepherdr task priority or task add --priority=: Critical lets it use all three, High keeps Critical for you, Normal lets it raise nothing. Lowering a task is always its own. You are never limited: you set any priority from the task's menu or a terminal. Only you set this.",
      },
      // the advisor: a question a task or a coordinator opens for the human can go to it (Ask the advisor on its card),
      // and goes by itself once it has waited this long; it answers questions and choices, never a permission, a plan
      // or what only the human decides (source.ts advise, advisor.ts). One headless run per question, read-only
      {
        group: 'Advisor',
        label: 'Advisor',
        key: 'advisor.agent',
        value: 'off',
        options: ['off', ...BASE_REVIEWERS],
        hint: 'Off: no advisor. Answers the questions tasks and coordinators open for you, when you ask it or once one has waited.',
      },
      { group: 'Advisor', label: 'Model', key: 'advisor.model', value: 'default', text: true },
      { group: 'Advisor', label: 'Effort', key: 'advisor.effort', value: 'default', options: [...EFFORTS] },
      ...chainRows(
        'advisor',
        'Advisor',
        [
          { label: 'Backup', key: 'advisor.fallback', value: 'off', options: ['off', ...BASE_REVIEWERS], hint: 'Answers instead where the advisor cannot run at all.' },
          { label: 'Backup model', key: 'advisor.fallbackModel', value: 'default', text: true },
          { label: 'Backup effort', key: 'advisor.fallbackEffort', value: 'default', options: [...EFFORTS] },
        ],
        BASE_REVIEWERS,
      ),
      {
        group: 'Advisor',
        label: 'Answers for you after',
        key: 'advisor.after',
        value: '2 min',
        options: [...ADVISOR_AFTER],
        hint: 'A question nobody answered goes to the advisor by itself after this long. Never a permission, a plan, or what only you decide.',
      },
      // the way back from a backup: the primary is asked, now and then, whether it answers again (source.ts
      // watchReturns, return.ts); go back starts each agent still on the backup again on what Settings name once it is
      // idle, tell me only says so in their chats. A probe is one tiny request of one CLI, never beside work on that model.
      // It applies to every backup above, so it sits under a group of its own, named for what it does
      {
        group: 'Back to the primary',
        label: 'When the primary is back',
        key: 'backup.watchReturn',
        value: 'go back',
        options: ['go back', 'tell me', 'off'],
        hint: 'Applies to every backup above. Asks the primary model now and then whether it answers again. Go back: each agent still on a backup starts again on it once idle, never mid-turn. Tell me: only says so in their chats. Off: never asks.',
      },
    ],
  },
  {
    // which agent and which reviewer a task of a raised priority runs on (engine.ts: a task's chain, its reviewer's chain): per
    // level, a whole chain of its own or none (Same as Normal), never half of Normal's. Read through Settings.harness and
    // the level's backups, so the caps, the model lists and the quota switch apply to these models like any other. On the screen
    // it is the Priority tab of Settings → Models; the name stays the feature's own ("Models by priority", as the docs call it):
    // nothing reads it at run time (a matrix section is never carried in a snapshot, so no page or search hit names it)
    name: 'Models by priority',
    matrix: true,
    about:
      "The models a task's agent and its reviewer run on at a raised priority (shepherdr task priority). A priority with an agent of its own sets a whole chain: that agent, its model and effort, and its own backups, never borrowing Normal's. Same as Normal sets none: its tasks run on Normal's chain, as Agents and How tasks work say. A task's own choice (task add --agent, Start with…) still wins over its priority. Model lists, caps and the quota switch apply to these models as to any other.",
    rows: LEVEL_ROLES.flatMap((role) => RAISED_LEVELS.flatMap((level) => levelRows(role, level, role === 'task' ? BASE_CHAT_CLIS : BASE_REVIEWERS))),
  },
  {
    // OpenCode's models the menus offer (models.ts scopeModels): this machine's OpenCode, so a machine's own or Everywhere
    // (the value reaches models.ts through Settings.scopeModels). The others stay usable by id
    name: 'OpenCode',
    levels: ['all', 'machine'],
    about: "The OpenCode models the menus offer. OpenCode lists every model it has, and this machine's OpenCode may be set to a few of them.",
    rows: [
      {
        label: 'Models shown',
        key: 'opencode.models',
        value: 'all',
        text: true,
        hint: 'Glob patterns on provider/model or on the model alone, any case, comma or space separated: *-free, or opencode/*-free, opencode-go/longcat-*. all (or empty): every model OpenCode lists. none: no model at all, OpenCode itself leaves the pickers and nothing new starts on it. The others stay usable by id.',
      },
    ],
  },
  {
    // the same list for every other chat CLI (models.ts splitScope), set at this machine or Everywhere like OpenCode's above
    name: AVAILABLE,
    levels: ['all', 'machine'],
    about: "The models each CLI offers on this machine. A CLI lists every model it has, and the machine's list may keep a few of them.",
    rows: [
      { label: 'Claude Code models shown', key: 'claude.models', value: 'all', text: true, hint: availableHint('Claude Code', 'claude-opus-*, claude-sonnet-*') },
      { label: 'Codex models shown', key: 'codex.models', value: 'all', text: true, hint: availableHint('Codex', 'gpt-6*, gpt-5.6-sol') },
      {
        label: 'pi models shown',
        key: 'pi.models',
        value: 'all',
        text: true,
        hint: `${availableHint('pi', 'spark/*, opencode-go/deepseek-*')} It applies on top of pi's own enabledModels: only a model both let through is offered.`,
      },
      {
        label: "OpenRouter's own list for pi",
        key: OPENROUTER_LIST_KEY,
        value: 'off',
        options: ['off', 'on'],
        levels: ['all', 'machine'],
        hint: "Off: pi's OpenRouter models are the ones pi itself lists, and its copy of OpenRouter's catalog can lag behind (a free model released the day before may be missing). On: Shepherdr also reads the list OpenRouter publishes, every time pi's list is read: a request to openrouter.ai with no key and nothing of this machine in it. A model OpenRouter added today is then known at once. It is used by its id (pi says it uses a custom model id) and, where pi's enabledModels is set and does not name it, left out of the menus. Only the human sets it.",
      },
      { label: 'Antigravity models shown', key: 'agy.models', value: 'all', text: true, hint: availableHint('Antigravity', 'gemini-3.8-*') },
    ],
  },
  {
    // the quota reads (plan-limits.ts, command-code-quota.ts, quota-estimate.ts, quotas.ts) and the share at which Shepherdr
    // warns (quota.alertAt, 4b). Not a page of its own: the Models page draws these rows above its summary (QuotaSettings).
    // Everywhere only. A run-out alerts whatever the warning share is set to
    name: QUOTAS,
    levels: ['all'],
    about: "What Shepherdr reads of each provider's quota, and when it warns. Shown on Settings → Models, above the summary.",
    rows: [...BASE_QUOTA_ROWS],
  },
  {
    // before a provider's quota runs out (quota-switch.ts, choose.ts): a new start skips an entry of its chain whose provider
    // has a usable reading with a window at or past this share, until the window refills or a fresher reading is below it.
    // Off by default: nothing changes until it is set. A space sets its own (a low-priority space leaves a provider at 60%
    // while another goes on to 90%): the most specific level that sets it wins (pick)
    name: QUOTA_SWITCH,
    about: "When a new start leaves a provider for the next entry of its chain, before the provider's quota runs out. Shown on Settings → Models → Limits & usage.",
    rows: [
      {
        label: 'Switch to backups at',
        key: 'quota.switchAt',
        value: 'off',
        num: { min: 10, max: 99, unit: '%', off: true },
        hint: "A new start skips an entry whose provider has a window of its quota at or past this share (read from the provider, or OpenCode Go's estimate), and goes to the next entry, until that window refills or a fresher reading is below it. Running agents are never touched, and a provider with no fresh reading is never skipped. Off: only a run-out, a cap or an error moves a start.",
      },
      {
        label: 'If no entry can start',
        key: 'quota.switchLast',
        value: 'use it anyway',
        options: ['use it anyway', 'wait for the refill'],
        hint: 'When the threshold alone keeps every entry of a chain from starting. Use it anyway: the first entry held only by the threshold starts, so the threshold never stalls a task. Wait for the refill: the task is held, as for a run-out, until a window refills or a fresher reading is below the threshold.',
      },
    ],
  },
  {
    // how many of one space's tasks work at once on this machine, inside the machine's own limit (engine.room): a space
    // that matters more may have more of them running. Off: only the machine's limit. Set at any of the three levels,
    // the most specific one that sets it wins (pick)
    name: 'Space',
    about:
      "The order of a space's tasks in this machine's queue, how many of them work at once here, and how many agents of one model or provider it may run at once. They work together with the machine's limits (Machine → Max tasks working at once, and Most at once per model or provider at this machine): a task starts only when every one has room. Off: only the machine's limits.",
    rows: [
      // a space's own order in the shared queue, at this machine's spaces only: no Everywhere or machine default, since
      // an order is only meaningful between the spaces of one machine (engine.heldTasks and engine.retryReviews)
      {
        label: 'Priority order of this space',
        key: 'space.priority',
        value: 'off',
        num: { min: 1, max: PLACE_MAX, off: true },
        levels: ['space'],
        hint: "1 is first, 2 next, and so on; a space with no number comes after every numbered one, and spaces with the same number go by how long their tasks waited. Strict: while the first space has a task that can start, no later space starts one — give it a Max tasks cap to leave room for the others, e.g. set space.priority 1 on lyvora-app and cap its working tasks at 2. A task marked first in line still goes ahead of every space. A task held behind one of another space's says how many are ahead of it and of which spaces. Set with shepherdr set space.priority 1 --space lyvora-app. The home space holds no tasks of its own, so it has no place in this order. Off: the order by age as before.",
      },
      {
        label: 'Max tasks of this space working at once',
        key: 'space.maxTasks',
        value: 'off',
        num: { min: 0, max: 200, off: true, limit: true },
        hint: "Caps this space's working tasks within the machine's own limit, so a space that matters more can have more of them running than the others. 0: the space starts no task (its tasks wait, held). No cap: only the machine's limit.",
      },
      // per provider or per model. Read at two levels, both applied (model-caps.ts, choose.ts): the machine's own value (Machine,
      // or Everywhere) is the machine's total, and a space's own value (pick: its own, else the machine's) is that space's
      // sub-limit inside it. A space's value never replaces the machine's total.
      {
        label: 'Most at once per model or provider',
        key: 'models.maxAtOnce',
        value: 'off',
        text: true,
        hint: `Most agents of one provider or model at once: pi.spark=4 caps every model of pi's spark provider, claude/claude-opus-5-5=2 one model (a model's own entry wins). Set at this machine or Everywhere it is the machine's total, for every space together; set for a space, that space's own sub-limit inside it (its own runs only). A task waits for a free slot of its model, and the others start past it. 0 blocks a model: nothing new starts on it, in any role, and a task whose every model is blocked is held until a limit changes. Agents already running on it keep running. Counts this machine's tasks and coordinators on it; requests from other apps on the same server are not seen. No entry: no cap per model (unlimited). Off: no caps at all.`,
      },
      {
        // a model kept for a priority: the tasks below that level never run on it (kept-models.ts, choose.ts); set in the
        // Priority tab of Settings → Models, or here as claude/claude-haiku-5-5=high, pi.anthropic=critical
        label: 'Models kept for a priority',
        key: MIN_PRIORITY_KEY,
        value: 'off',
        text: true,
        hint: "Keeps a model for the tasks at or above a priority: claude/claude-haiku-5-5=high keeps Haiku 5.5 for High and Critical tasks, pi.anthropic=critical keeps every pi Anthropic model for Critical ones. A provider (claude, pi.anthropic) or one model (claude/claude-haiku-5-5; its own entry wins over its provider's). A task below the level never starts, resumes or takes over on it: that model counts as blocked for that task alone, so its chain goes on to the next model, and a task whose every model is kept waits and says why. Agents already running on it keep running. Coordinators and the advisor are outside it. Off: no models kept.",
      },
      {
        // a model's tier (shared/model-tiers.ts): read by shepherdr models catalog, and by nothing that picks a model yet. Set
        // at this machine or Everywhere, never per space: the tiers are the operator's reading of the models, not a space's
        label: 'Model tiers',
        key: TIERS_KEY,
        value: TIERS_DEFAULT,
        text: true,
        levels: ['all', 'machine'],
        hint: 'Gives each model a tier, free, local, mid or top, which shepherdr models catalog shows; nothing runs by it yet. The first rule that holds decides: an entry (pattern=tier, where * matches any characters: claude*/*haiku*=mid, opencode.opencode-go/*=mid, pi.spark/*=local), else local (this machine’s own model server), else free (a price of 0, or a -free or :free name), else a known price (mid up to $6 of output per million tokens, top above). A model none of them gives has no tier. Set Everywhere or at this machine. Off: no entries, the rules alone. Only the human sets it.',
      },
      {
        // the model policy (shared/model-policy.ts, server/live/model-policy-run.ts): off, or suggest, which proposes changes to
        // the tasks' chain and applies one only when the human asks for it. Set Everywhere or at this machine, as the tiers are
        label: 'Model policy',
        key: POLICY_KEY,
        value: 'off',
        options: [...POLICY_MODES],
        levels: ['all', 'machine'],
        hint: 'Off (the default): nothing is proposed. Suggest: the policy proposes changes to the tasks’ chain, from the tiers, the lists the CLIs offer and the finished tasks, and a proposal is applied only when the human applies it. Set Everywhere or at this machine. Only the human sets it.',
      },
      {
        label: 'Free models the policy may test and offer',
        key: POLICY_ADMIT_KEY,
        value: POLICY_ADMIT_DEFAULT,
        text: true,
        levels: ['all', 'machine'],
        hint: 'The free models that may be tested and offered, as model key patterns separated by commas (* matches any characters): by default the free ones of OpenCode, Command Code and OpenRouter (opencode.opencode/*, opencode.opencode-go/*, pi.commandcode/*, pi.openrouter/*). Claude Code, Antigravity and the local models are never tested by it: a pattern added here is what widens it. A free model that matches, that its CLI lists and that the chain does not run yet is offered once it passed its test (or ran here). Off: none is tested or offered. Set Everywhere or at this machine. Only the human sets it.',
      },
      {
        label: 'Tiers of the tasks’ chain, in order',
        key: POLICY_ORDER_KEY,
        value: POLICY_ORDER_DEFAULT,
        text: true,
        levels: ['all', 'machine'],
        hint: 'The tiers the policy puts the tasks’ chain in, in this order: free, local, mid. A position of a tier not listed here is not moved. Set Everywhere or at this machine. Only the human sets it.',
      },
      {
        // the model tests (model-test.ts, model-tests.ts): the gate of the free models the policy offers. Off by default: a test runs
        // only when the human asks for one
        label: 'Test new free models',
        key: POLICY_TEST_KEY,
        value: 'off',
        options: [...POLICY_TEST_MODES],
        levels: ['all', 'machine'],
        hint: 'On: Shepherdr tests each free model its CLIs list, one at a time, on a basic programming exercise in a folder of its own, and offers only the ones that pass. Off (the default): a model is tested only when the human asks (shepherdr models test <model>). A model the human blocked, a router and a model its provider says takes no tools are never tested by themselves. Set Everywhere or at this machine. Only the human sets it.',
      },
    ],
  },
  {
    // Done tasks archive themselves after a set time, work they kept may expire, and chat files may be trimmed
    // (engine.autoArchive, keptSweep, pruneTaskInbox)
    name: 'Tasks',
    about: 'When Done tasks archive themselves, when work they kept may be removed, and how long chat files stay.',
    rows: [
      { label: 'Archive Done after', key: 'tasks.archiveAfter', value: '7 days', num: { min: 1, max: 3650, unit: 'days', one: 'day', off: true } },
      {
        label: 'Remove kept work after',
        key: 'tasks.keptExpiry',
        value: 'off',
        num: { min: 1, max: 3650, unit: 'days', one: 'day', off: true },
        hint: 'A Done task whose worktree or branch holds uncommitted or unmerged work keeps it, and is named in this space’s news once a week. Set this to remove that work this long after it was kept, saying so in news. Off (the default): only the weekly reminder, never a removal. Work a task was written to after it was kept is never removed.',
      },
      {
        label: 'Remove chat files after',
        key: 'tasks.inboxKeep',
        value: 'off',
        num: { min: 1, max: 3650, unit: 'days', one: 'day', off: true },
        hint: 'When a task archives, attachments older than this are removed from its chat, and a removed picture or video says so in place of the tile. Off (the default): files stay until the task is deleted, which still removes its chat’s files.',
      },
    ],
  },
  {
    // Autopilot's heartbeat, a trigger (trigger.ts): when its coordinator goes through its HEARTBEAT.md (a time rule),
    // and the news that wakes it at once (event rules; the rest waits for the heartbeat), then the checklist itself (a
    // row of its own at each level, sections). Any limit the human wants is words in the checklist
    name: AUTOPILOT,
    about:
      'On Autopilot, a coordinator works on its own within what you asked for, and asks you when unsure. Each heartbeat, it goes through its checklist; a space whose state gives it nothing to act on is skipped, one quiet line instead of a turn (add a line of its own saying (wake me anyway) to be woken every time). The news you pick wakes it at once. Want a limit, such as 5 new tasks a day? Write it in the checklist.',
    rows: [
      { label: 'Heartbeat', key: 'heartbeat.when', value: HEARTBEAT_RULE },
      { label: 'Wakes at once on', key: 'heartbeat.on', value: 'all news' },
    ],
  },
  {
    // the published names the web app answers to besides loopback: a foreign Host is refused with 421 until the
    // operator names it here (upstream 3.x's service/auth.ts). Never the operator's host name in the repository.
    name: 'App',
    levels: ['all', 'machine'],
    about:
      'The host names this app answers to, besides its own loopback address. Set the name your phone uses before the release that refuses unknown hosts: until then only the loopback page works. Nothing of this machine goes in the repository.',
    rows: [
      {
        label: 'Allowed hosts',
        key: 'app.hosts',
        value: '',
        text: true,
        hint: 'Comma-separated host names your published page uses, e.g. app.example.com. Loopback addresses always work, including through a local port forward. On this machine: shepherdr set app.hosts <host>. Read at once; no restart needed.',
      },
    ],
  },
  {
    // each machine's own: when its tasks may start (engine.release holds the rest as Queued) and when its coordinator
    // hears that it struggles (health.ts). Load is the 1-minute load average, in multiples of the machine's cores
    name: 'Machine',
    levels: ['all', 'machine'],
    about: "When a machine starts more tasks, and when its coordinator hears that it struggles. Set one machine's own to fit its cores and memory.",
    rows: [
      {
        group: 'Working tasks',
        label: 'Max tasks working at once',
        key: 'machine.maxTasks',
        value: '10',
        num: { min: 0, max: 200, off: true, limit: true },
        hint: 'Tasks that work on this machine at once. 0: this machine starts no task (they wait, held). No cap: unlimited.',
      },
      // the 5-minute load: the 1-minute one swings between a tenth and three times the cores within minutes while builds
      // come and go, so it let tasks start in every lull. CPU pressure (Linux PSI) is the share of time some task waited
      // for a CPU: off unless set (health.ts busy)
      { group: 'Working tasks', label: 'Wait while CPU load is over', key: 'machine.startLoad', value: '1× cores', num: CORES, hint: 'The 5-minute load average, against the cores.' },
      {
        group: 'Working tasks',
        label: 'Wait while CPU pressure is over',
        key: 'machine.startPressure',
        value: 'off',
        num: { ...PCT, off: true },
        hint: 'The share of the last minute some task spent waiting for a CPU (Linux pressure, /proc/pressure/cpu).',
      },
      // memory and I/O pressure, each its own (Linux PSI; off unless set, health.ts busy)
      {
        group: 'Working tasks',
        label: 'Wait while memory pressure is over',
        key: 'machine.startMemoryPressure',
        value: 'off',
        num: { ...PCT, off: true },
        hint: 'The share of the last minute some task spent waiting for memory (Linux pressure, /proc/pressure/memory). Past it the coordinator is told once it stays over, as for the CPU load.',
      },
      {
        group: 'Working tasks',
        label: 'Wait while I/O pressure is over',
        key: 'machine.startIoPressure',
        value: 'off',
        num: { ...PCT, off: true },
        hint: 'The share of the last minute some task spent waiting on disk or network I/O (Linux pressure, /proc/pressure/io). Past it the coordinator is told once it stays over, as for the CPU load.',
      },
      { group: 'Working tasks', label: 'Wait while memory is over', key: 'machine.startMemory', value: '80%', num: PCT },
      // swap in use is the sign memory is short while the memory share still looks calm: off unless set
      {
        group: 'Working tasks',
        label: 'Wait while swap is over',
        key: 'machine.startSwap',
        value: 'off',
        num: { ...PCT, off: true },
        hint: 'The share of swap in use (Linux, /proc/meminfo). Memory in swap is memory short: the machine crawls with its memory share under 80%. Past it the coordinator is told once it stays over, as for the CPU load.',
      },
      // the load averages take minutes to show what a start adds: tasks Shepherdr starts by itself go one at a time
      // (engine.release, source.goBack); one you or a coordinator add starts at once when there is room
      {
        group: 'Working tasks',
        label: 'Start one task at most every',
        key: 'machine.startEvery',
        value: '2 min',
        num: { min: 0, max: 30, step: 0.5, unit: 'min', zero: true },
        hint: "The tasks Shepherdr starts by itself (held ones, the way back's) go this far apart, so each one's load shows before the next. 0: as many at once as there's room for.",
      },
      { group: 'Tell its coordinator when', label: 'CPU load stays over (2 min)', key: 'machine.alertLoad', value: '1.5× cores', num: { ...CORES, off: true } },
      { group: 'Tell its coordinator when', label: 'Memory is over', key: 'machine.alertMemory', value: '90%', num: { ...PCT, off: true } },
      { group: 'Tell its coordinator when', label: 'Disk is over', key: 'machine.alertDisk', value: '90%', num: { ...PCT, off: true } },
      { group: 'Tell its coordinator when', label: 'herdr stops answering', key: 'machine.alertHerdr', value: 'on', options: ['on', 'off'] },
    ],
  },
  {
    // a task's shared browser closes after this long with no agent command and no one watching it in its Browser panel
    // (browser.ts closeIdle); its sign-ins stay, and the next command or a look starts it again
    name: 'Browser',
    about:
      "A task's browser closes after this long with no agent using it and no one watching it, so it stops using CPU. Sign-ins stay; the agent's next command or opening the Browser panel starts it again.",
    rows: [{ label: 'Close idle browser after', key: 'browser.idleClose', value: '10 min', num: { min: 1, max: 1440, unit: 'min', off: true } }],
  },
  {
    // an idle agent's pane and CLI are parked (source.ts parkIdleAgents, SHE-72): the chat keeps its session, and the
    // next message to it starts it again on the same session. Coordinators have their own gate, off until the operator
    // answers whether they are parked too
    name: 'Idle agents',
    levels: ['all', 'machine'],
    about:
      'An agent idle this long has its pane and CLI closed, so it stops using memory: its chat keeps its session, and a message there starts it again on the same session. Off: agents run until their task ends or you restart them.',
    rows: [
      {
        label: 'Park idle agents after',
        key: 'agents.idleClose',
        value: '120 min',
        num: { min: 1, max: 1440, unit: 'min', off: true },
        hint: "A task's agent idle this long is parked. Never one at work, on a menu, asking you something, with background work of its own still counting, with a message waiting to go in, or while its task's review or merge holds it.",
      },
      {
        label: 'Park idle coordinators after',
        key: 'agents.idleCloseCoordinators',
        value: 'off',
        num: { min: 1, max: 1440, unit: 'min', off: true },
        hint: "A space's coordinator too, on the same rule. Off: a coordinator runs until you restart it, whatever it idles.",
      },
    ],
  },
  {
    // what buzzes from each place's coordinator chat (shared/alerts.ts notifies); a machine's or space's own is set from its row's menu
    name: 'Notify',
    about:
      "Which alerts a place's coordinator chat sends you. All: every new message too. Needs me: its questions and alerts. Off: none, and its row stays quiet. Tasks alert you either way. A place can set its own from its menu in the sidebar.",
    rows: [{ label: 'Notify', key: NOTIFY_KEY, value: NOTIFY_DEFAULT, options: [...NOTIFY] }],
  },
  {
    // what waits on you, told by a command of yours too (wait-alerts.ts): your own notifier, a Telegram bot or a desktop
    // notification. Each wait once, after the delay; one answered sooner runs nothing
    name: 'Alert command',
    levels: ['all', 'machine'],
    about:
      "A command of yours told what waits for you here: each question, plan, choice, permission or task that needs you, once it has waited this long without an answer; one answered sooner runs nothing. A question the advisor will answer by itself is held until it hands back, fails, waits for room or runs out of time, and tells nothing if it answers; Done command marks one you were told about when it ends. It runs through sh as <command> <title> <message> <key> (a key of its own for each wait), so ~ and words of your own work. A coordinator whose Notify is Off is left out; tasks are told either way. While it is set, Shepherdr's agents start with SHEPHERDR_NOTIFIES=1, so a notifier of their CLI's own can stand aside. Off: none.",
    rows: [
      {
        label: 'Alert command',
        key: 'alerts.command',
        value: 'off',
        text: true,
        hint: "A command of yours told what waits for you: each question, plan, choice, permission or task that needs you, of an agent of any CLI, once it has waited the time below; one answered sooner runs nothing. It runs through sh as <command> <title> <message> <key>. Off: none. Web writes of a command here need this page's own proof; shepherdr set still works from a local terminal.",
      },
      { label: 'Tell it after', key: 'alerts.after', value: '10 s', options: [...ALERT_AFTER] },
      {
        label: 'Done command',
        key: 'alerts.doneCommand',
        value: 'off',
        text: true,
        hint: "A command of yours told when a wait you were alerted about ends, as <command> <key> <how it ended>, with the same key the alert got so a notifier can mark the message it sent (answer, relay, advisor, or the task moved on). Off: none. Web writes of a command here need this page's own proof; shepherdr set still works from a local terminal.",
      },
    ],
  },
  {
    // the zone every time rule's times are in: Autopilot's heartbeats and automations
    name: 'Time zone',
    levels: ['all'],
    about: 'The time zone of every schedule: heartbeats and automations, on every machine.',
    rows: [{ label: 'Time zone', key: 'time.zone', value: OWN_ZONE, text: true }],
  },
  {
    // talk to type (src/dictation.ts, server/live/dictate.ts): the phone records, the machine that serves Shepherdr
    // writes it down with whisper.cpp. The model is a multilingual one, so one setting writes down Portuguese and
    // English; nothing of the recording is kept
    name: 'Dictation',
    levels: ['all', 'machine'],
    about:
      'Talk to type shows on its own; what it needs is here: whisper.cpp on the machine that serves Shepherdr (sudo apt install whisper.cpp) and a model file. The model is multilingual, so the same setting writes down more than one language; Language is what whisper is told, or Detect it to let it work the language out (a whisper code like es also works). The recording is written down and dropped: nothing of it is kept. Only the machine that serves the web app writes down, so a value set for another machine is not used.',
    rows: [
      { label: 'Model', key: 'dictate.model', value: '~/.local/share/shepherdr-whisper/ggml-base.bin', text: true },
      { label: 'Language', key: 'dictate.language', value: 'Detect it', options: ['Detect it', 'English', 'Portuguese'] },
    ],
  },
  {
    name: 'Alerts and voice',
    levels: ['all'],
    about: 'The same on every machine and space.',
    rows: [
      { label: 'Alerts on', key: 'alerts', value: 'No device yet', options: ['Add this device'] },
      { label: 'Voice agent', key: 'voice.service', value: 'ElevenLabs', options: ['ElevenLabs'] },
    ],
  },
]

/** the CLI a pair's agent runs, by these settings: its herdr kind; nothing for a backup that is off */
const roleKind = (role: PairName, get: (key: string) => string): string | undefined =>
  kindOf(get(PAIRS[role].cli)) ?? (role === 'task' || role === 'coordinator' || role === 'reviewer' ? 'claude' : undefined)

/** a role's Model and Effort rows as its CLI has them, by these settings (r.value is the row's own): a pick of its
 *  models and of the levels its model takes, each showing what it starts with (a level the model lacks shows as the
 *  nearest it has); a CLI that can't list its models takes any id; one Shepherdr passes neither to picks its own. The
 *  models are this machine's picks first (pinned, then recent), then the CLI's own order. Each pair of keys takes the CLI
 *  its own cli key names: a role's agent, or one of the two backups' own, so each backup offers what its own CLI has. */
export function agentRow(r: Row, get: (key: string) => string, picksOfKind: (kind: string) => { pinned: string[]; recent: string[] } = picksOf): Row {
  // a CLI that offers no model (its list is none) is not offered for a new choice, as a model its list leaves out is not: the
  // one the row names already stays, with its words
  if (
    r.options &&
    (CHAT_AGENT_KEYS.has(r.key) || isFallback(r.key) || REVIEWER_PICK_KEYS.has(r.key) || REVIEWER_BACKUP_KEYS.includes(r.key) || ADVISOR_CLI_KEYS.includes(r.key) || levelKeyOf(r.key)?.what === 'cli')
  )
    return {
      ...r,
      options: r.options.filter((o) => {
        const k = kindOf(o)
        return o === r.value || !k || !noModels(k)
      }),
    }
  // only a role's own model and effort, or a backup's, are a pick of a CLI's: dictate.model, say, is free text
  const own = pairOfKey(r.key)
  if (!own) return r
  const kind = kindOf(get(own.pair.cli))
  const c = kind ? modelsOf(kind) : undefined
  // a level whose agent is Same as Normal has no chain to pick a model or effort for: it says so, where a backup says off
  if (!kind && levelKeyOf(own.pair.cli)?.n === 0) return { ...r, value: SAME_AS_NORMAL, fixed: true, text: false, hint: undefined }
  // nothing to choose: a row too, and no hint about what it would follow (there is no CLI to follow it on)
  if (!kind || !c) return { ...r, value: kind ? `${CLI_NAME[kind] ?? kind}'s own` : 'off', fixed: true, text: false, hint: undefined }
  const what = own.what
  const stored = pairValue(get, own.pair, 'model')
  const model = findModel(kind, stored)
  if (what === 'model') {
    // a CLI that offers no model has none to pick, and takes no free text either: only default stays, with the reason
    if (!c.models.length && !noModels(kind)) return { ...r, value: stored }
    const picks = picksOfKind(kind)
    // an older model it still takes by id stays on offer while it is pinned or was picked, as in the restart sheet
    // (one Shepherdr's own list leaves out is not: leaving it out is the human's choice, and a pick does not undo it)
    const saved = (c.others ?? []).filter((m) => (picks.pinned.includes(m.id) || picks.recent.includes(m.id)) && !excludedModel(kind, m.id))
    const ordered = orderByPicks([...c.models, ...saved], picks)
    const labels = ordered.map((m) => m.label)
    const ids = Object.fromEntries(ordered.map((m) => [m.label, m.id]))
    // what it starts on, when that is a model the CLI no longer lists: still offered, to be replaced
    if (model && !labels.includes(model.label)) {
      labels.push(model.label)
      ids[model.label] = model.id
    }
    const none = noModels(kind)
      ? { hint: `${CLI_NAME[kind] ?? kind} offers no model on this machine (${scopeKeyOf(kind)} is none): nothing new starts on it. Make a model available in Models → Available models.` }
      : {}
    return { ...r, text: false, value: model?.label ?? 'default', options: ['default', ...labels], ordered: true, ids, ...none }
  }
  const levels = effortsOf(kind, stored)
  if (!levels.length) return { ...r, value: 'none', fixed: true, hint: undefined }
  return { ...r, value: effortFor(kind, r.value, stored) ?? 'default', options: ['default', ...levels] }
}

const ROWS: Row[] = []
const KEYS: string[] = []
/** each key's first row and the levels it may be set at (its row's, else its section's, else all three), found by key: pick() asks
 *  for them on every read, so the answer must not cost a walk of the whole catalogue (it grows with every section) */
const ROW_OF = new Map<string, Row>()
const LEVELS_OF = new Map<string, LevelKind[]>()
const CHAT_AGENT_KEYS = new Set(['task.agent', 'coordinator.agent'])
const REVIEWER_PICK_KEYS = new Set(['reviewer.agent'])

/** Keep exported CLI lists, agent/backup option pickers, and Quotas rows synced with configured Claude accounts. */
export function syncAccountLists() {
  const list = accounts()
  const extraIds = list.map((a) => a.id)
  const extraLabels = list.map((a) => a.label)
  const order = withAfterClaude(BASE_ORDER, 'claude', extraIds)
  const chat = new Set(chatKinds())
  CLIS.splice(0, CLIS.length, ...order.map(nameOf))
  CHAT_CLIS.splice(0, CHAT_CLIS.length, ...order.filter((k) => chat.has(k)).map(nameOf))
  for (const k of Object.keys(KIND)) delete KIND[k]
  for (const k of order) KIND[nameOf(k)] = k
  for (const k of Object.keys(CLI_NAME)) delete CLI_NAME[k]
  for (const k of order) CLI_NAME[k] = nameOf(k)
  REVIEWERS.splice(0, REVIEWERS.length, ...withAfterClaude(BASE_REVIEWERS, 'Claude Code', extraLabels))

  const quotas = CATALOG.find((s) => s.name === QUOTAS)
  if (quotas) {
    const accountRows: Row[] = list.map((a) => ({
      label: a.label,
      key: `quota.${a.id}`,
      value: 'on',
      options: ['on', 'off'],
      hint: `${a.label}'s own /usage, read in a sealed run that changes nothing (needs bubblewrap). Off: no read.`,
    }))
    quotas.rows.splice(0, quotas.rows.length, BASE_QUOTA_ROWS[0], ...accountRows, ...BASE_QUOTA_ROWS.slice(1))
  }

  for (const s of CATALOG) {
    for (const r of s.rows) {
      if (CHAT_AGENT_KEYS.has(r.key)) r.options = [...CHAT_CLIS]
      else if (isFallback(r.key)) r.options = ['off', ...CHAT_CLIS]
      else if (REVIEWER_PICK_KEYS.has(r.key)) r.options = [...REVIEWERS]
      else if (REVIEWER_BACKUP_KEYS.includes(r.key) || ADVISOR_CLI_KEYS.includes(r.key)) r.options = ['off', ...REVIEWERS]
      else {
        // a level's chain: its primary is Same as Normal or a CLI, its backups off or a CLI (a task's agent: a chat CLI; its reviewer: a headless one)
        const lk = levelKeyOf(r.key)
        if (lk?.what === 'cli') r.options = [lk.n === 0 ? SAME_AS_NORMAL : 'off', ...(lk.role === 'task' ? CHAT_CLIS : REVIEWERS)]
      }
    }
  }

  ROWS.splice(0, ROWS.length, ...CATALOG.flatMap((s) => s.rows))
  KEYS.splice(0, KEYS.length, ...ROWS.map((r) => r.key))
  ROW_OF.clear()
  LEVELS_OF.clear()
  for (const s of CATALOG)
    for (const r of s.rows)
      if (!ROW_OF.has(r.key)) {
        ROW_OF.set(r.key, r)
        LEVELS_OF.set(r.key, r.levels ?? s.levels ?? ['all', 'machine', 'space'])
      }
}

onAccountsReload(syncAccountLists)
syncAccountLists()

/** the choices a setting offers, as its row of Settings has them (undefined for a free value or an unknown key) */
export const optionsOf = (key: string): string[] | undefined => {
  accounts()
  return ROW_OF.get(key)?.options
}

export function defaultOf(key: string) {
  accounts()
  return ROW_OF.get(key)?.value
}

/** the model a role's backup starts on, and the Settings row it is set in: the coordinators' backup has its own pair, and
 *  follows the tasks' one while that is at default (a model its CLI doesn't have is no takeover: engine.backupFor) */
export function backupModelOf(role: 'task' | 'coordinator', get: (key: string) => string): { model: string; row: string } {
  const pair = PAIRS[role === 'task' ? 'backup' : 'coordinatorBackup']
  const model = pairValue(get, pair, 'model')
  const follows = role === 'coordinator' && get(pair.model).trim().toLowerCase() === 'default' && model.trim().toLowerCase() !== 'default'
  return { model, row: role === 'task' || follows ? 'Tasks → Backup model' : 'Coordinators → Backup model' }
}

/** a level defaults are set at: Everywhere, this machine, or one of its spaces */
export type LevelKind = 'all' | 'machine' | 'space'
export type Level = 'all' | 'machine' | { space: string }

const kindOfLevel = (l: Level): LevelKind => (typeof l === 'string' ? l : 'space')
/** the levels a key may be set at: its own row's, else its section's, else all three */
const levelsOf = (key: string): LevelKind[] => {
  accounts()
  return LEVELS_OF.get(key) ?? ['all', 'machine', 'space']
}

type Values = Record<string, string>

/** a value that says Same as Normal, however it was written */
const isSame = (value: string) => value.trim().toLowerCase() === SAME_AS_NORMAL.toLowerCase()

export interface Stored {
  everywhere: Values
  machine: Values
  spaces: Record<string, Values>
  /** the format of models.maxAtOnce's words (CAPS_FORMAT); none for a file written before it */
  capsFormat?: number
}

/** the defaults you set, at their levels */
export class Settings {
  /** the folder it reads and writes, taken when it is made: a test's world keeps its own, whatever comes after it */
  private dir = home()
  private d: Stored

  /** seed: these values, kept only in memory (the demo's) */
  constructor(private seed?: Stored) {
    accounts()
    const raw = (seed ?? readJson<Record<string, unknown>>('settings.json', {}, this.dir)) as Record<string, unknown>
    const keep = (v: unknown) => Object.fromEntries(Object.entries(upgrade((v ?? {}) as Values)).filter(([k, x]) => KEYS.includes(k) && typeof x === 'string' && !refuse(k, x))) as Values
    if (raw.everywhere) {
      // the space level was the project level before spaces came (read here too: Settings may start before migrate.ts)
      const spaces = (raw.spaces ?? raw.projects ?? {}) as Record<string, unknown>
      heartbeats([raw.everywhere as Values, (raw.machine ?? {}) as Values], Object.values(spaces) as Values[])
      this.d = { everywhere: keep(raw.everywhere), machine: keep(raw.machine), spaces: Object.fromEntries(Object.entries(spaces).map(([k, v]) => [k, keep(v)])) }
      this.convertCaps(raw, [['everywhere', raw.everywhere], ['machine', raw.machine], ...Object.entries(spaces).map(([k, v]) => [`space ${k}`, v] as [string, unknown])])
      // settings no longer kept (Autopilot's old limits and wake picks) leave the file too
      if (JSON.stringify(this.d) !== JSON.stringify(raw)) this.save()
      this.scopeModels()
      return
    }
    // settings.json once held one level, set Everywhere (and before that scopes, many task settings and one CLI for
    // every agent): its values go to All machines, but a machine's capacity was each machine's own and stays so
    const all = (typeof raw.all === 'object' && raw.all ? raw.all : raw) as Record<string, unknown>
    const one = all.agent ?? all['coordinator.agent'] ?? (typeof all['worker.agent'] === 'string' ? all['worker.agent'].split(' · ')[0] : undefined)
    if (typeof one === 'string') {
      all['task.agent'] ??= one
      all['coordinator.agent'] ??= one
    }
    for (const [k, old] of Object.entries(OLD_VALUES)) if (typeof all[k] === 'string' && old[all[k]]) all[k] = old[all[k]]
    const old = keep(all)
    const mine = (k: string) => k.startsWith('machine.')
    this.d = {
      everywhere: Object.fromEntries(Object.entries(old).filter(([k]) => !mine(k))),
      machine: Object.fromEntries(Object.entries(old).filter(([k]) => mine(k))),
      spaces: {},
    }
    this.convertCaps(raw, [['everywhere', all]])
    this.scopeModels()
  }

  /** a file from before the harness keys (no capsFormat): each models.maxAtOnce text it holds that is written another way now is
   *  logged, and the file is marked (saved with its next write, as the constructor saves a changed file) so this runs once */
  private convertCaps(raw: Record<string, unknown>, levels: [string, unknown][]) {
    if (raw.capsFormat === CAPS_FORMAT) return
    this.d.capsFormat = CAPS_FORMAT
    if (this.seed) return
    for (const [name, v] of levels) {
      const text = (v as Values | undefined)?.['models.maxAtOnce']
      if (typeof text !== 'string') continue
      const fit = fitCaps(text)
      if (fit.converted || fit.lowered.length) console.error(`shepherdr: models.maxAtOnce at ${name} "${text}" is kept as "${fit.text}"`)
    }
  }

  private save() {
    if (!this.seed) writeJson('settings.json', this.d, this.dir)
  }

  /** this machine's lists of available models (claude.models, codex.models, pi.models, opencode.models, agy.models) reach
   *  models.ts here, at each load and change: models.ts can't import this file. A seeded world (the demo's, a dry run's
   *  copy) keeps its own and never sets the live ones */
  private scopeModels() {
    if (this.seed) return
    for (const key of SCOPE_KEYS) scopeText(key.slice(0, key.indexOf('.')), this.pick(key, 'machine').value)
    setOpenRouterList(this.pick(OPENROUTER_LIST_KEY, 'machine').value === 'on')
  }

  /** the values set at one level */
  private at(l: Level): Values {
    return l === 'all' ? this.d.everywhere : l === 'machine' ? this.d.machine : (this.d.spaces[l.space] ?? {})
  }

  /** a key's value at a level and where it comes from: that level, one above it, or Shepherdr's own default */
  pick(key: string, l: Level = 'machine'): { value: string; from: LevelKind | 'default' } {
    const ok = levelsOf(key)
    const chain: Level[] = l === 'all' ? ['all'] : l === 'machine' ? ['machine', 'all'] : [l, 'machine', 'all']
    for (const x of chain) {
      const v = ok.includes(kindOfLevel(x)) ? this.at(x)[key] : undefined
      if (v !== undefined) return { value: v, from: kindOfLevel(x) }
    }
    return { value: defaultOf(key) ?? '', from: 'default' }
  }

  /** a key's value as it is read, and where it comes from: a backup key at default reads the key it follows (FOLLOWS),
   *  and says which (rows, shepherdr show) */
  readAt(key: string, l: Level = 'machine'): { value: string; from: LevelKind | 'default'; follows?: string } {
    const p = this.pick(key, l)
    if (p.value === OWN_DEFAULT) return { ...p, value: 'default' }
    const up = FOLLOWS[key]
    if (!up || p.value.trim().toLowerCase() !== 'default') return p
    const q = this.pick(up, l)
    return q.value.trim().toLowerCase() === 'default' ? p : { ...q, follows: up }
  }

  /** a key's value for a space of this machine (none: the machine's own) */
  get(key: string, space?: string): string {
    return this.pick(key, space ? { space } : 'machine').value
  }

  /** set (or with null, unset) a value at a level (Everywhere when none); refused values say why */
  set(key: string, value: string | null, l: Level = 'all'): { ok: boolean; error?: string; note?: string } {
    accounts()
    if (!KEYS.includes(key)) return { ok: false, error: `No setting ${key}` }
    if (!levelsOf(key).includes(kindOfLevel(l))) {
      const levels = levelsOf(key)
      return {
        ok: false,
        error: !levels.includes('space')
          ? levels.includes('machine')
            ? `${key} is set Everywhere or for one machine, not a space.`
            : `${key} is set Everywhere only.`
          : `${key} is a space's own setting: add --space NAME.`,
      }
    }
    /** what the human is told of a value kept otherwise than written (a model's limit lowered to its provider's) */
    let note: string | undefined
    if (value !== null) {
      const lk = levelKeyOf(key)
      // a task's level chain starts chat agents, as its Normal chain does: its CLIs need a chat reader (a level's reviewers are headless)
      const levelChat = lk?.role === 'task' && lk.what === 'cli' && !isSame(value) && value.trim().toLowerCase() !== 'off'
      const chat = key === 'task.agent' || key === 'coordinator.agent' || (isFallback(key) && value.trim().toLowerCase() !== 'off') || levelChat
      const err = refuse(key, value) ?? (chat ? chatProblem(kindOf(value) ?? value) : undefined) ?? this.unfit(key, value, l)
      if (err) return { ok: false, error: err }
      const num = numOf(key)
      // a number is kept with its unit, however it was written ("13", "1.5x", "80 %")
      if (num) value = numValue(num, value)!
      else if (key === 'heartbeat.when') value = timeRule(value)
      else if (key === 'heartbeat.on') value = eventsText(eventRules(value))
      else if (key === 'time.zone') value = value.trim()
      else if (key === MIN_PRIORITY_KEY) {
        const p = parseMinPriority(value)
        value = p.ok && p.entries.length ? formatMinPriority(p.entries) : 'off'
      } else if (key === TIERS_KEY) {
        // kept as parsed: the pattern lowercased, the tiers in the order written, off for none
        const p = parseTiers(value)
        if (p.ok) value = formatTiers(p.entries)
      } else if (key === POLICY_ADMIT_KEY) {
        // the admit patterns lowercased and joined, off for none
        const p = parseAdmit(value)
        if (p.ok) value = formatAdmit(p.patterns)
      } else if (key === POLICY_ORDER_KEY) {
        const p = parseOrder(value)
        if (p.ok) value = formatOrder(p.tiers)
      } else if (key === 'models.maxAtOnce') {
        // old provider names are written in the harness form, and a model's own limit above its provider's is lowered to it:
        // the note says what was kept instead
        const fit = fitCaps(value)
        const words = [fit.converted ? `Kept as ${fit.text}.` : '', fit.lowered.length ? `Lowered to fit their provider: ${loweredWords(fit.lowered)}.` : ''].filter(Boolean)
        if (words.length) note = words.join(' ')
        value = fit.text
      }
      // the entries by model are kept as read: patterns and levels lowercase, none for no file, a path as it was written
      else if (key === 'tasks.contextFilesByModel') {
        const p = parseContextFilesByModel(value)
        value = p.ok ? formatByModel(p.entries) || 'off' : value
      } else if (key === 'tasks.hostRulesByModel') {
        const p = parseHostRulesByModel(value)
        value = p.ok ? formatByModel(p.entries) || 'off' : value
      }
      // a level's agent is kept as Same as Normal, or by its CLI's name; its backups as off, or by their CLI's name
      else if (lk?.what === 'cli') value = isSame(value) ? SAME_AS_NORMAL : value.trim().toLowerCase() === 'off' ? 'off' : (CLI_NAME[kindOf(value) ?? ''] ?? value)
      // a CLI is kept by its name, however it was written
      else if (isBackupCli(key) && value.trim().toLowerCase() === 'off') value = 'off'
      else if (key.endsWith('.agent') || isBackupCli(key)) value = CLI_NAME[kindOf(value)!]
    }
    const at = typeof l === 'object' ? (this.d.spaces[l.space] ??= {}) : this.at(l)
    if (value === null) delete at[key]
    else at[key] = value
    if (typeof l === 'object' && !Object.keys(at).length) delete this.d.spaces[l.space]
    this.save()
    if (SCOPE_KEYS.includes(key) || key === OPENROUTER_LIST_KEY) this.scopeModels()
    this.choseModel(key, value, l)
    return note ? { ok: true, note } : { ok: true }
  }

  /** a model chosen here is one of the human's picks: first among the recent ones in every model list (a world of its
   *  own, the demo's, keeps its picks to itself) */
  private choseModel(key: string, value: string | null, l: Level) {
    if (this.seed || value === null) return
    const own = pairOfKey(key)
    if (own?.what !== 'model') return
    // the tasks' backup model is one the tasks' backup CLI has, and the coordinators' one while it follows it; the
    // coordinators' own model, one its own backup CLI has
    const kinds =
      own.pair === PAIRS.backup
        ? [this.kindOf('backup', l), this.pick(PAIRS.coordinatorBackup.model, l).value.trim().toLowerCase() === 'default' ? this.kindOf('coordinatorBackup', l) : undefined]
        : [kindOf(this.pick(own.pair.cli, l).value)]
    for (const kind of kinds) {
      const picked = kind ? findModel(kind, value) : undefined
      if (kind && picked) rememberModel(kind, picked.id)
    }
  }

  /**
   * Set several values as one write (a space's move up or down the queue, a model chain's reorder): each is tried on a
   * copy of every level first, so a value any of them refuses leaves none of them written. The copy becomes this one only
   * after every value passed, and the file is saved once: no reader can see a half-shifted chain.
   */
  setMany(moves: { key: string; value: string | null; level: Level }[]): { ok: boolean; error?: string } {
    const trial = this.copy()
    for (const m of moves) {
      const r = trial.set(m.key, m.value, m.level)
      if (!r.ok) return { ok: false, error: r.error }
    }
    this.d = trial.d
    this.save()
    for (const m of moves) {
      if (SCOPE_KEYS.includes(m.key) || m.key === OPENROUTER_LIST_KEY) this.scopeModels()
      this.choseModel(m.key, m.value, m.level)
    }
    return { ok: true }
  }

  /** a role's whole chain as this level reads it, Primary first: moving it carries each CLI with its own model and effort */
  chainAt(role: ChainRole, l: Level): { cli: string; model: string; effort: string }[] {
    return rolePairs(role).map((p) => ({ cli: this.readAt(p.cli, l).value, model: this.readAt(p.model, l).value, effort: this.readAt(p.effort, l).value }))
  }

  /** one chain op (the `model-chain` action's): a move, an insert, a remove or a reset, at this level */
  chainOp(role: ChainRole, op: ChainOp, l: Level): { ok: boolean; error?: string } {
    switch (op.op) {
      case 'move':
        return this.moveChain(role, op.from, op.to, l)
      case 'insert':
        return this.insertChain(role, op.at, op.cli, l)
      case 'remove':
        return this.removeChain(role, op.at, l)
      case 'reset':
        return this.resetChain(role, l)
    }
  }

  /** move one whole entry to another position, writing the chain only at this level and all of it in one save */
  moveChain(role: ChainRole, from: number, to: number, l: Level): { ok: boolean; error?: string } {
    return this.writeChain(
      role,
      (entries) => {
        if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= entries.length || to >= entries.length) return { ok: false, error: 'Choose two positions in this chain.' }
        if (levelChainOf(role) && !kindOf(entries[0].cli)) return { ok: false, error: 'This priority follows Normal: it has no entries to move.' }
        const next = entries.filter((_, i) => i !== from)
        next.splice(to, 0, entries[from])
        return { ok: true, entries: next }
      },
      l,
    )
  }

  /** insert a new entry above a position, starting on the CLI of the row it was opened from; a full chain refuses whole */
  insertChain(role: ChainRole, at: number, cli: string, l: Level): { ok: boolean; error?: string } {
    return this.writeChain(
      role,
      (entries) => {
        if (!Number.isInteger(at) || at < 0 || at >= entries.length) return { ok: false, error: 'Choose a position in this chain.' }
        if (!kindOf(cli)) return { ok: false, error: 'Choose an agent CLI for the new entry.' }
        if (levelChainOf(role) && !kindOf(entries[0].cli) && at > 0) return { ok: false, error: 'This priority follows Normal: give it a Primary first.' }
        if (entries.every((x) => !!kindOf(x.cli))) return { ok: false, error: `This chain already has a primary and ${MAX_BACKUPS} backups.` }
        const drop = entries.findLastIndex((x) => !kindOf(x.cli))
        const next = entries.filter((_, i) => i !== drop)
        next.splice(at - (drop < at ? 1 : 0), 0, { cli, model: 'default', effort: 'default' })
        return { ok: true, entries: next }
      },
      l,
    )
  }

  /** remove one entry, and compact the chain: the later ones move up, so no off entry is left between them (the off ones go
   *  to the end). A chain needs its Primary (the advisor's may be off, which is no advisor); an entry that is off is no entry */
  removeChain(role: ChainRole, at: number, l: Level): { ok: boolean; error?: string } {
    return this.writeChain(
      role,
      (entries) => {
        if (!Number.isInteger(at) || at < 0 || at >= entries.length) return { ok: false, error: 'Choose a position in this chain.' }
        if (!kindOf(entries[at].cli)) return { ok: false, error: 'That position has no entry to remove.' }
        const on = entries.filter((x, i) => i !== at && !!kindOf(x.cli))
        if (!on.length && role !== 'advisor') return { ok: false, error: 'The Primary is the only entry: change its agent instead, a chain needs one.' }
        return { ok: true, entries: [...on, ...entries.slice(on.length).map(() => ({ cli: 'off', model: 'default', effort: 'default' }))] }
      },
      l,
    )
  }

  /** the whole chain of a role at this level back to what the level above gives: every key of it that this level sets is
   *  removed, in one save (nothing to remove is a write of nothing) */
  resetChain(role: ChainRole, l: Level): { ok: boolean; error?: string } {
    if (!isChainRole(role)) return { ok: false, error: 'No such model chain.' }
    const moves = roleKeys(role)
      .filter((key) => this.pick(key, l).from === kindOfLevel(l))
      .map((key) => ({ key, value: null, level: l }))
    return moves.length ? this.setMany(moves) : { ok: true }
  }

  /** the writes that make `entries` a role's chain at a level: every position's CLI, model and effort */
  chainWrites(role: ChainRole, entries: { cli: string; model: string; effort: string }[], l: Level): { key: string; value: string; level: Level }[] {
    return rolePairs(role).flatMap((p, i) => this.pairWrites(p, entries[i], l))
  }

  /** the writes that make one slot read `entry` at a level: its CLI, model and effort, or only those named in `only` */
  pairWrites(
    p: { cli: string; model: string; effort: string },
    entry: { cli: string; model: string; effort: string },
    l: Level,
    only?: Set<'cli' | 'model' | 'effort'>,
  ): { key: string; value: string; level: Level }[] {
    // Coordinator → Backup 1 still follows the tasks' pair while its value is plain default. A moved or inserted
    // entry that means this CLI's own default must say so explicitly, or the slot would silently change its model.
    const own = (what: 'model' | 'effort') => (p.cli === PAIRS.coordinatorBackup.cli && entry[what].trim().toLowerCase() === 'default' ? OWN_DEFAULT : entry[what])
    const all = [
      { what: 'cli' as const, key: p.cli, value: entry.cli },
      { what: 'model' as const, key: p.model, value: own('model') },
      { what: 'effort' as const, key: p.effort, value: own('effort') },
    ]
    return all.filter((x) => !only || only.has(x.what)).map(({ key, value }) => ({ key, value, level: l }))
  }

  /** the one writer behind a move, an insert and a remove: the trial checks every CLI, model and effort before any key changes */
  private writeChain(
    role: ChainRole,
    change: (entries: { cli: string; model: string; effort: string }[]) => { ok: true; entries: { cli: string; model: string; effort: string }[] } | { ok: false; error: string },
    l: Level,
  ): { ok: boolean; error?: string } {
    if (!isChainRole(role)) return { ok: false, error: 'No such model chain.' }
    const entries = this.chainAt(role, l)
    // a priority that follows Normal (its Agent is Same as Normal) has no entry, and its backups are ignored: it reads as a chain
    // of entries that are off, so an insert makes the new one its primary, and no stale backup is carried along
    const follows = !!levelChainOf(role) && !kindOf(entries[0]?.cli ?? '')
    const next = change(follows ? entries.map(() => ({ cli: 'off', model: 'default', effort: 'default' })) : entries)
    if (!next.ok) return next
    return this.setMany(this.chainWrites(role, next.entries, l))
  }

  /** the picks a role's model rows lead with: this machine's, or none for a world of its own (the demo's) */
  picksAt(kind: string) {
    return this.seed ? NO_PICKS : picksOf(kind)
  }

  /** a copy of every level's values, to try writes on (a dry run, profiles.ts): it never reaches this one or the file */
  copy(): Settings {
    return new Settings(structuredClone(this.d))
  }

  /** the Everywhere level, as the main machine hands it to the others */
  everywhere(): Values {
    return { ...this.d.everywhere }
  }

  /** take the main machine's Everywhere level (this one is not the main one) */
  adopt(all: Values) {
    accounts()
    // read as today's words, as a level loaded from settings.json is: the main machine may run older code
    const next = Object.fromEntries(Object.entries(upgrade(all)).filter(([k, v]) => KEYS.includes(k) && typeof v === 'string' && !refuse(k, v)))
    if (JSON.stringify(next) === JSON.stringify(this.d.everywhere)) return false
    this.d.everywhere = next
    this.save()
    this.scopeModels()
    return true
  }

  /** the CLI a pair's agent runs at a level (a role's own, or a backup's): its herdr kind; nothing for an unset backup */
  kindOf(role: PairName, l: Level = 'machine'): string | undefined {
    return roleKind(role, (k) => this.pick(k, l).value)
  }

  /** the CLIs that read a pair's model (or effort) at a level and the levels below it (unfit): what is set there has to
   *  fit a backup that will use it, a space's own included. A role's own pair is its CLI's at that level; the tasks'
   *  backup pair is read by their backup, and by the coordinators' while theirs is at default (FOLLOWS); the
   *  coordinators' own pair only where their backup has one of its own */
  private pairKinds(pair: Pair, what: 'model' | 'effort', l: Level): string[] {
    if (pair !== PAIRS.backup && pair !== PAIRS.coordinatorBackup) return [kindOf(this.pick(pair.cli, l).value)].filter((k): k is string => !!k)
    const at: Level[] = l === 'all' ? ['all', 'machine'] : [l]
    const spaces: Level[] = l === 'all' || l === 'machine' ? Object.keys(this.d.spaces).map((space) => ({ space }) as Level) : []
    const kinds = [...at, ...spaces].flatMap((x) => {
      // only a level that will read this value has to fit it: one whose own key is stored would win over it
      if (x !== l && !this.readsAt(x, l, pair[what])) return []
      const get = (k: string) => this.pick(k, x).value
      // the tasks' pair is read by their first backup, and by the coordinators' first backup while its own is at default;
      // later backups have their own model and effort keys and must not constrain this pair
      if (pair === PAIRS.backup)
        return get(PAIRS.coordinatorBackup[what]).trim().toLowerCase() === 'default' ? [kindOf(get(PAIRS.backup.cli)), kindOf(get(PAIRS.coordinatorBackup.cli))] : [kindOf(get(PAIRS.backup.cli))]
      return [kindOf(get(PAIRS.coordinatorBackup.cli))]
    })
    return [...new Set(kinds.filter((k): k is string => !!k))]
  }

  /** whether a value set at a level would be the one a level below reads it: the first level of its chain that stores the
   *  key is that one, or this value's when none does (pairKinds) */
  private readsAt(x: Level, l: Level, key: string): boolean {
    const chain: Level[] = x === 'all' ? ['all'] : x === 'machine' ? ['machine', 'all'] : [x, 'machine', 'all']
    // the level being set already holds it: it is written after this check
    const first = chain.find((y) => y === l || this.at(y)[key] !== undefined)
    return first === undefined || first === l
  }

  /** why a model or effort doesn't fit the CLI its own pair of keys names at a level: it lists what does */
  private unfit(key: string, value: string, l: Level): string | undefined {
    const own = pairOfKey(key)
    if (!own || value.trim().toLowerCase() === 'default' || value === OWN_DEFAULT) return undefined
    const kinds = this.pairKinds(own.pair, own.what, l).filter((k) => !!modelsOf(k))
    // no CLI to ask (its own or none set): an effort is one of the levels Shepherdr knows
    if (!kinds.length) return own.what === 'effort' && !EFFORTS.includes(value.trim().toLowerCase()) ? `Pick one of: ${EFFORTS.join(' · ')}.` : undefined
    if (own.what === 'model') {
      const listed = kinds.filter(knowsModels)
      if (!listed.length || listed.some((k) => findModel(k, value))) return undefined
      // (a CLI that offers no model keeps every one of its models in `others`, still taken by id)
      const labels = [
        ...new Set(
          listed.flatMap((k) => {
            const c = modelsOf(k)
            return (noModels(k) ? (c?.others ?? []) : (c?.models ?? [])).map((m) => m.label)
          }),
        ),
      ]
      const them = listed.map((k) => CLI_NAME[k]).join(' nor ')
      return listed.length === 1
        ? `${CLI_NAME[listed[0]]} has no model ${value}. Pick one of: default · ${labels.join(' · ')}.`
        : `Neither ${them} has a model ${value}. Pick one of: default · ${labels.join(' · ')}.`
    }
    const model = pairValue((k) => this.pick(k, l).value, own.pair, 'model')
    const levels = [...new Set(kinds.flatMap((kind) => effortsOf(kind, model)))]
    if (levels.includes(value.trim().toLowerCase())) return undefined
    const levelWords = levels.length ? `takes ${['default', ...levels].join(' · ')}.` : 'has no effort levels.'
    if (kinds.length === 1) return `${findModel(kinds[0], model)?.label ?? CLI_NAME[kinds[0]]} ${levelWords}`
    const which = kinds.map((k) => findModel(k, model)?.label ?? CLI_NAME[k])
    return levels.length ? `${which.join(' and ')} take ${['default', ...levels].join(' · ')}.` : `${which.join(' and ')} have no effort levels.`
  }

  /** what every new brief is told about how to work, for a space (none: this machine), with what the coordinator set
   *  for one task (task add --set) on top */
  ways(space?: string, set: Values = {}): Ways {
    return this.waysAt(space ? { space } : 'machine', set)
  }

  private waysAt(l: Level, set: Values = {}): Ways {
    const get = (key: string) => set[key] ?? this.pick(key, l).value
    const merge = get('brief.merge')
    const rounds = Number.parseInt(get('review.rounds'), 10)
    return {
      review: get('brief.review') !== 'off',
      mustFix: get('review.mustFix'),
      rounds: Number.isFinite(rounds) && rounds > 0 ? rounds : 3,
      merge: merge === 'ask me first' ? merge : 'on its own',
      waitChecks: merge === 'after GitHub checks',
    }
  }

  /** who set each line of a brief's Settings block that differs from Shepherdr's own default, for a space (none: this
   *  machine): the coordinator for this one task (set), else the most specific level it comes from */
  setBy(space?: string, set: Values = {}, level?: PriorityLevel): Partial<Record<Said, SetBy>> {
    return this.setByAt(space ? { space } : 'machine', set, level)
  }

  private setByAt(l: Level, set: Values = {}, level?: PriorityLevel): Partial<Record<Said, SetBy>> {
    const by = (...keys: string[]): SetBy | undefined => {
      if (keys.some((k) => k in set)) return 'task'
      const froms = keys
        .map((k) => ({ ...this.pick(k, l), key: k }))
        .filter((p) => p.from !== 'default' && p.value !== defaultOf(p.key))
        .map((p) => p.from)
      return (['space', 'machine', 'all'] as const).find((f) => froms.includes(f))
    }
    // a raised priority with a chain of its own names the agent and the reviewer: the level they come from is the level of
    // those keys, and the role's own are no part of it
    const levelChain = (role: LevelRole) =>
      this.levelOwnsAt(role, level, l) ? levelPairs(role, level).flatMap((p, n) => (n === 0 || kindOf(this.pick(p.cli, l).value) ? [p.cli, p.model, p.effort] : [])) : undefined
    const all: Record<Said, SetBy | undefined> = {
      review: by('brief.review'),
      // a backup reviewer's three keys mark the line only where the line shows one: with it off, and with Review off,
      // the Reviewer line reads as the plain one
      reviewer: by(
        ...(levelChain('reviewer') ?? [
          'reviewer.agent',
          'reviewer.model',
          'reviewer.effort',
          ...(this.waysAt(l, set).review
            ? chainNames('reviewer')
                .filter((n) => kindOf(set[PAIRS[n].cli] ?? this.pick(PAIRS[n].cli, l).value))
                .flatMap((n) => Object.values(PAIRS[n]))
            : []),
        ]),
      ),
      mustFix: by('review.mustFix'),
      rounds: by('review.rounds'),
      merge: by('brief.merge'),
      agent: by(...(levelChain('task') ?? ['task.agent', 'task.model', 'task.effort'])),
    }
    return Object.fromEntries(Object.entries(all).filter(([, v]) => v)) as Partial<Record<Said, SetBy>>
  }

  /** A launch snapshot, with the same per-role inheritance as other settings. Never part of a task's saved brief. */
  instructions(role: 'coordinator' | 'task' | 'reviewer', space?: string): string {
    const p = this.pick(`${role}.instructions`, space ? { space } : 'machine')
    const scope = { all: 'Everywhere', machine: 'this machine', space: `space ${space}`, default: 'default' }[p.from]
    return `Private instructions for ${role} (from ${scope}):\n${p.value.trim() || '(none)'}`
  }

  /** Autopilot's heartbeat at a level */
  heartbeat(l: Level = 'machine'): Heartbeat {
    return { time: this.pick('heartbeat.when', l).value, on: eventRules(this.pick('heartbeat.on', l).value), zone: this.zone() }
  }

  /** the time zone of every time rule */
  zone() {
    return this.pick('time.zone', 'all').value
  }

  /** how long a task's shared browser may sit idle before it closes, in ms, at a level; null: it never does */
  idleClose(l: Level = 'machine'): number | null {
    const n = Number.parseFloat(this.pick('browser.idleClose', l).value)
    return Number.isFinite(n) && n > 0 ? n * 60_000 : null
  }

  /** how long an agent may sit idle before Shepherdr parks it (closes its pane and CLI), in ms, at a level; null: it
   *  never does. Coordinators have their own gate (agents.idleCloseCoordinators), off by default (SHE-72) */
  agentIdleClose(l: Level = 'machine'): number | null {
    const n = Number.parseFloat(this.pick('agents.idleClose', l).value)
    return Number.isFinite(n) && n > 0 ? n * 60_000 : null
  }

  coordinatorIdleClose(l: Level = 'machine'): number | null {
    const n = Number.parseFloat(this.pick('agents.idleCloseCoordinators', l).value)
    return Number.isFinite(n) && n > 0 ? n * 60_000 : null
  }

  /** when this machine's tasks may start, and when its coordinator is told it struggles, as numbers */
  machine(l: 'all' | 'machine' = 'machine'): MachineLimits {
    const get = (key: string) => this.pick(key, l).value
    const num = (key: string) => {
      const n = Number.parseFloat(get(key))
      return Number.isFinite(n) && n > 0 ? n : null
    }
    return {
      max: this.taskLimit('machine.maxTasks', l),
      startLoad: num('machine.startLoad'),
      startPressure: num('machine.startPressure'),
      startMemoryPressure: num('machine.startMemoryPressure'),
      startIoPressure: num('machine.startIoPressure'),
      startEvery: num('machine.startEvery'),
      startMemory: num('machine.startMemory'),
      startSwap: num('machine.startSwap'),
      alertLoad: num('machine.alertLoad'),
      alertMemory: num('machine.alertMemory'),
      alertDisk: num('machine.alertDisk'),
      alertHerdr: get('machine.alertHerdr') !== 'off',
    }
  }

  /** the most agents at once per provider or per model (models.maxAtOnce), as entries; none while it is off (model-caps.ts).
   *  Without a space: the machine's total, read at this machine (its own, else Everywhere's). With one: that space's
   *  sub-limit, its own value or else the machine's; the caller applies both (choose.ts), so a space's value never
   *  replaces the machine's total */
  maxAtOnce(space?: string): MaxEntry[] {
    const p = parseMaxAtOnce(this.pick('models.maxAtOnce', space ? { space } : 'machine').value)
    return p.ok ? p.entries : []
  }

  /** the models kept for a priority (models.minPriority), as entries, read at this space (its own, else the machine's); none
   *  while it is off or can't be read (kept-models.ts). The engine asks keptFor of them for a task's level (choose.ts) */
  minPriority(space?: string): KeptEntry[] {
    const p = parseMinPriority(this.pick(MIN_PRIORITY_KEY, space ? { space } : 'machine').value)
    return p.ok ? p.entries : []
  }

  /** the model tiers (models.tiers), as entries: this machine's own value, else Everywhere's, else the default (model-tiers.ts).
   *  None when the text can't be read: the rules alone then, since the refusal named the fault when it was set */
  tiers(): TierEntry[] {
    const p = parseTiers(this.pick(TIERS_KEY, 'machine').value)
    return p.ok ? p.entries : []
  }

  /** a task count limit at a level, as a number: 0 starts none, and off (no cap) is null, unlimited. An unset count is the
   *  row's default (the number in its row), never none */
  private taskLimit(key: string, l: 'all' | 'machine' | { space: string }): number | null {
    const v = this.pick(key, l).value.trim().toLowerCase()
    const n = Number.parseFloat(v)
    // off is no cap; a value no longer readable (the settings never write one) reads as the row's default, never as 0
    return v === 'off' ? null : Number.isFinite(n) && n >= 0 ? Math.round(n) : defaultOf(key)?.trim().toLowerCase() === 'off' ? null : Math.round(Number.parseFloat(defaultOf(key) ?? '0'))
  }

  /** how many of one space's tasks may work on this machine at once (space.maxTasks, inside the machine's own limit): the
   *  most specific level that sets it. 0: none may start (a real limit, not off); null: the space has no cap of its own (off) */
  spaceMax(space: string): number | null {
    return this.taskLimit('space.maxTasks', { space })
  }

  /** a space's place in this machine's queue (space.priority): 1 first, lower numbers before higher ones; null for a space
   *  with no number, which comes after every numbered space. It is a space's own setting: no machine or Everywhere value.
   *  A value stored by hand outside the range is no place at all, never the number it starts with */
  spacePriority(space: string): number | null {
    const v = this.pick('space.priority', { space }).value.trim()
    if (!/^[0-9]+$/.test(v)) return null
    const n = Number(v)
    return n >= 1 && n <= PLACE_MAX ? n : null
  }

  /** the CLI, model and effort tasks or coordinators start with, or tasks are reviewed by, for a space (none: this
   *  machine); nothing for a CLI's own default. A task's or coordinator's harness also carries that CLI's extra flags.
   *  `level`: the priority of the task it is for. A level that sets a chain of its own (Settings → Models → Priority) names it for
   *  the tasks and the reviewers of that priority; one that sets none (Same as Normal), normal, and the coordinator
   *  read the role's own keys, as they always did */
  harness(role: 'task' | 'coordinator' | 'reviewer', space?: string, level?: PriorityLevel): { kind: string; model?: string; effort?: string; flags?: string[] } {
    return this.harnessAt(role, space ? { space } : 'machine', level)
  }

  /** whether a priority level sets a chain of its own for a role at a space (none: this machine): its agent names a CLI. One
   *  that is Same as Normal sets none, and its tasks read Normal's keys, backups included */
  levelOwns(role: LevelRole, level: PriorityLevel | undefined, space?: string): boolean {
    return this.levelOwnsAt(role, level, space ? { space } : 'machine')
  }

  private levelOwnsAt(role: LevelRole, level: PriorityLevel | undefined, l: Level): level is RaisedLevel {
    const raised = raisedLevelOf(level)
    return !!raised && !!kindOf(this.pick(levelPair(role, raised, 0).cli, l).value)
  }

  /** the backups of a level's chain for a role that are on, in turn, each with the model and effort it starts on */
  private levelBackupsAt(role: LevelRole, level: RaisedLevel, l: Level): { kind: string; model?: string; effort?: string }[] {
    return levelPairs(role, level)
      .slice(1)
      .flatMap((pair) => {
        const kind = kindOf(this.pick(pair.cli, l).value)
        return kind ? [{ kind, ...this.modelIn(pair, kind, l) }] : []
      })
  }

  /** a pair of keys' model and effort as its CLI takes them, for a space (none: this machine), reading `get` (the values a
   *  task keeps for itself first, as backupsFor passes them): a backup of a level's chain, whose pair is not one of PAIRS' names */
  pairModel(pair: { cli: string; model: string; effort: string }, kind: string, space?: string, get?: (key: string) => string): { model?: string; effort?: string } {
    const l: Level = space ? { space } : 'machine'
    return this.modelIn(pair, kind, l, get ?? ((key: string) => this.pick(key, l).value))
  }

  /** a level's chain for a role, read as a task of that level at a space reads it: its backups, in turn (the primary is
   *  harness); none while the level sets no chain of its own */
  levelBackups(role: LevelRole, level: PriorityLevel | undefined, space?: string): { kind: string; model?: string; effort?: string }[] {
    const l: Level = space ? { space } : 'machine'
    return this.levelOwnsAt(role, level, l) ? this.levelBackupsAt(role, level, l) : []
  }

  private harnessAt(role: 'task' | 'coordinator' | 'reviewer', l: Level, level?: PriorityLevel) {
    // a raised priority with a chain of its own: its primary is the level's, with that CLI's extra flags as a task's have them
    if (role !== 'coordinator' && this.levelOwnsAt(role, level, l)) {
      const pair = levelPair(role, level, 0)
      // levelOwnsAt has just read it: a CLI
      const own = kindOf(this.pick(pair.cli, l).value) as string
      const extra = role === 'task' ? this.flagsAt(own, l) : []
      return { kind: own, ...this.modelIn(pair, own, l), ...(extra.length ? { flags: extra } : {}) }
    }
    const kind = this.kindOf(role, l)!
    // no flags slot on a harness that has none: an older record, a test's exact object and a restart's words stay as
    // they were, while a space's flag row still reaches the launch through the one field it fills.
    // these rows are for task agents only: a space's coordinator does not inherit them, and the brief's Agent line
    // must not claim flags a coordinator never receives (SHEP-266)
    const flags = role === 'task' ? this.flagsAt(kind, l) : []
    return { kind, ...this.modelAt(role, kind, l), ...(flags.length ? { flags } : {}) }
  }

  /** extra launch flags for `kind` at this level (SHEP-266): the nearest space/machine/Everywhere row, or none.
   *  A hand-edited value that no longer passes is left out rather than breaking a launch. */
  flags(kind: string, space?: string): string[] {
    return this.flagsAt(kind, space ? { space } : 'machine')
  }

  private flagsAt(kind: string, l: Level): string[] {
    const v = this.pick(`tasks.${baseKind(kind)}_flags`, l).value
    if (!v || /^(none|default)$/i.test(v.trim())) return []
    return cleanFlagsLine(kind, v)
  }

  /** which instruction files a task's agent reads, for a space (none: this machine): all, unless it says worktree or project.
   *  `key`: the model key its agent starts on (models-summary.ts keyOf), whose entry in tasks.contextFilesByModel wins over
   *  the plain setting (context-by-model.ts) */
  contextFiles(space?: string, key?: string): ContextFiles {
    const own = key ? byModel(this.contextFilesByModel(space), key) : undefined
    if (own) return own
    const v = this.pick('tasks.contextFiles', space ? { space } : 'machine').value
    return v === 'worktree' || v === 'project' ? v : 'all'
  }

  /** the entries of tasks.contextFilesByModel for a space (none: this machine); none while it is off or can't be read */
  contextFilesByModel(space?: string): ByModel<ContextFiles>[] {
    const p = parseContextFilesByModel(this.pick('tasks.contextFilesByModel', space ? { space } : 'machine').value)
    return p.ok ? p.entries : []
  }

  /** the path of the host rules file for a space's task agents (none: this machine's); empty for no file. `key`: the model key
   *  its agent starts on, whose entry in tasks.hostRulesByModel wins over the plain setting, and may be none */
  hostRules(space?: string, key?: string): string {
    const own = key ? byModel(this.hostRulesByModel(space), key) : undefined
    if (own !== undefined) return own
    const v = this.pick('tasks.hostRules', space ? { space } : 'machine').value.trim()
    return /^(none|off|default)$/i.test(v) ? '' : v
  }

  /** the entries of tasks.hostRulesByModel for a space (none: this machine); none while it is off or can't be read */
  hostRulesByModel(space?: string): ByModel<string>[] {
    const p = parseHostRulesByModel(this.pick('tasks.hostRulesByModel', space ? { space } : 'machine').value)
    return p.ok ? p.entries : []
  }

  /** the backup reviewer's CLI, model and effort, for a space (none: this machine), with what the coordinator set for one
   *  task on top (task add --set); nothing while it is off, so a brief's Reviewer line reads as it always has */
  reviewerBackup(space?: string, set: Values = {}): { kind: string; model?: string; effort?: string } | undefined {
    return this.reviewerBackupAt(space ? { space } : 'machine', set)
  }

  /** the backup reviewers, in turn (the chain's ones that are on), for a space (none: this machine), with what the
   *  coordinator set for this task first */
  reviewerBackups(space?: string, set: Values = {}, level?: PriorityLevel): { kind: string; model?: string; effort?: string }[] {
    return this.reviewerBackupsAt(space ? { space } : 'machine', set, level)
  }

  private reviewerBackupsAt(l: Level, set: Values = {}, level?: PriorityLevel): { kind: string; model?: string; effort?: string }[] {
    // a level with a chain of its own has its own backups only, never Normal's; a backup reviewer this one task keeps for
    // itself (task add --set reviewer.fallback…) is its own choice, which wins over its priority
    if (this.levelOwnsAt('reviewer', level, l) && !Object.keys(set).some((k) => k.startsWith('reviewer.fallback'))) return this.levelBackupsAt('reviewer', level, l)
    const get = (key: string) => set[key] ?? this.pick(key, l).value
    return chainNames('reviewer').flatMap((n) => {
      const kind = kindOf(get(PAIRS[n].cli))
      return kind ? [{ kind, ...this.modelIn(PAIRS[n], kind, l, get) }] : []
    })
  }

  private reviewerBackupAt(l: Level, set: Values = {}) {
    const get = (key: string) => set[key] ?? this.pick(key, l).value
    const kind = kindOf(get(PAIRS.reviewBackup.cli))
    return kind ? { kind, ...this.modelIn(PAIRS.reviewBackup, kind, l, get) } : undefined
  }

  /** the advisor's CLI, model and effort for a space (none: this machine), or its nth backup's (true: the 1st); nothing
   *  while that one is off */
  advisor(space?: string, backup: boolean | number = false): { kind: string; model?: string; effort?: string } | undefined {
    const l: Level = space ? { space } : 'machine'
    const n = backup === true ? 1 : backup === false ? 0 : backup
    const name = n ? chainNames('advisor')[n - 1] : undefined
    if (n && !name) return undefined
    const pair = name ? PAIRS[name] : PAIRS.advisor
    const kind = kindOf(this.pick(pair.cli, l).value)
    return kind ? { kind, ...this.modelIn(pair, kind, l) } : undefined
  }

  /** the command told what waits on you (alerts.command); nothing while it is off */
  alertCommand(): string | undefined {
    const v = this.get('alerts.command').trim()
    return v && v.toLowerCase() !== 'off' ? v : undefined
  }

  /** the command told when a wait you were alerted about ends (alerts.doneCommand); nothing while it is off */
  doneCommand(): string | undefined {
    const v = this.get('alerts.doneCommand').trim()
    return v && v.toLowerCase() !== 'off' ? v : undefined
  }

  /** how long a wait stays open before the alert command is told of it (alerts.after), in ms */
  alertAfter(): number {
    const m = /^(\d+) (s|min)$/.exec(this.get('alerts.after'))
    return m ? Number(m[1]) * (m[2] === 'min' ? 60_000 : 1000) : 10_000
  }

  /** how long a question waits for the human before it goes to the advisor by itself, for a space; null: never */
  advisorAfter(space?: string): number | null {
    const v = this.pick('advisor.after', space ? { space } : 'machine').value
    const m = /^(\d+) min$/.exec(v)
    return m ? Number(m[1]) * 60_000 : null
  }

  /** a role's model and effort as its CLI takes them, for a space (none: this machine): one it doesn't have is its
   *  own default, a level its model lacks the nearest it has; nothing for the CLI's own. `own`: a value a task keeps
   *  for itself (its own --set), read before the space's. A backup's pair is one of PAIRS': the tasks' (backup) or the
   *  coordinators' (coordinatorBackup), whose model and effort are read from the tasks' pair while they are at default */
  modelOf(role: PairName, kind?: string, space?: string, own?: (key: string) => string): { model?: string; effort?: string } {
    const l: Level = space ? { space } : 'machine'
    return this.modelAt(role, kind ?? this.kindOf(role, l), l, own)
  }

  private modelAt(role: PairName, kind: string | undefined, l: Level, own?: (key: string) => string): { model?: string; effort?: string } {
    return this.modelIn(PAIRS[role], kind, l, own ?? ((key: string) => this.pick(key, l).value))
  }

  /** one pair of keys' model and effort as a CLI takes them: one it doesn't have is its own default, a level its model
   *  lacks the nearest it has; nothing for the CLI's own */
  private modelIn(pair: Pair, kind: string | undefined, l: Level, get = (key: string) => this.pick(key, l).value): { model?: string; effort?: string } {
    if (!kind) return {}
    const stored = pairValue(get, pair, 'model')
    const model = stored === 'default' ? undefined : knowsModels(kind) ? findModel(kind, stored)?.id : modelsOf(kind) ? stored : undefined
    return { model, effort: effortFor(kind, pairValue(get, pair, 'effort'), model) }
  }

  /** what a row's reset goes back to: its value one level up or, while that is default, the key a backup key follows there
   *  (the followed key's own value at this level, where it may be set) */
  private resetTo(key: string, l: Level, up: Level): { value: string; from: LevelKind | 'default' } {
    const shown = (p: { value: string; from: LevelKind | 'default' }) => (p.value === OWN_DEFAULT ? { ...p, value: 'default' } : p)
    const above = this.pick(key, up)
    const peer = FOLLOWS[key]
    if (!peer || above.value.trim().toLowerCase() !== 'default') return shown(above)
    const q = this.pick(peer, l)
    return shown(q.value.trim().toLowerCase() === 'default' ? above : q)
  }

  /** a backup's Model row whose CLI has no model for the value it reads — its own, or the tasks' pair's while it follows:
   *  said where it is read, so that a backup which won't go in (engine.ts backupFor) is no surprise */
  private modelProblem(key: string, read: { value: string }, l: Level): string | undefined {
    const own = pairOfKey(key)
    if (!own || own.what !== 'model' || (own.pair !== PAIRS.backup && own.pair !== PAIRS.coordinatorBackup)) return undefined
    // default is no model at all: a backup set to it starts on its CLI's own
    if (read.value.trim().toLowerCase() === 'default') return undefined
    const kind = kindOf(this.pick(own.pair.cli, l).value)
    if (!kind || !knowsModels(kind) || findModel(kind, read.value)) return undefined
    return `${read.value} is no model ${CLI_NAME[kind] ?? kind} has: this backup doesn't go in until you set one here.`
  }

  /** every key with its value for a space (none: this machine) and where it comes from, as shepherdr show prints
   *  them */
  lines(space?: string, host = 'this machine') {
    accounts()
    const l: Level = space ? { space } : 'machine'
    const name = { space: 'this space', machine: host, all: 'Everywhere', default: 'default' }
    const keys = (told: boolean) =>
      // a chain's 2nd to 10th backups only once they are on: the rest say nothing
      CATALOG.filter((s) => !!(s.told || s.prompt) === told).flatMap((s) =>
        s.rows
          .filter((r) => r.key !== 'alerts' && !(r.chain && r.chain.n > 1 && !kindOf(this.readAt(extraPair(r.chain.of as Chain, r.chain.n).cli, l).value)) && !this.levelSilent(r.key, l))
          .map((r) => {
            const p = this.readAt(r.key, l)
            // a backup's own key at default reads the tasks' pair's, which the line says
            const from = `${name[p.from]}${p.follows ? `, the tasks' backup's ${p.follows === 'backup.model' ? 'model' : 'effort'}` : ''}`
            // a trigger in words, as the human hears it; the rule as kept under it, for an agent to change
            const words = this.words(r.key, p.value)
            return words ? `${r.key.padEnd(26)} ${words.trim()}  (${from})\n${''.padEnd(27)}as written: ${p.value}` : `${r.key.padEnd(26)} ${p.value}  (${from})`
          }),
      )
    return `What agents are told (private launch instructions and new briefs):\n${keys(true).join('\n')}\n\nHow Shepherdr runs:\n${keys(false).join('\n')}`
  }

  /** a level's key that says nothing now, so shepherdr show leaves it out: every key of its chain but the agent while that is
   *  Same as Normal (nothing of it is read), and a 2nd to 10th backup until it is on */
  private levelSilent(key: string, l: Level): boolean {
    const lk = levelKeyOf(key)
    if (!lk || (lk.n === 0 && lk.what === 'cli')) return false
    if (!this.levelOwnsAt(lk.role, lk.level, l)) return true
    return lk.n > 1 && !kindOf(this.pick(levelPair(lk.role, lk.level, lk.n).cli, l).value)
  }

  /** a trigger setting in plain words, on a line after its value; nothing for the others */
  words(key: string, value: string) {
    if (key === 'heartbeat.when') {
      const next = nextWords(value, this.zone())
      return `\n${''.padEnd(27)}${timeWords(value, this.zone())}${next.length ? `; next ${next.join(', ')}` : ''}`
    }
    return key === 'heartbeat.on' ? `\n${''.padEnd(27)}${eventWords(eventRules(value))}` : ''
  }

  /** a trigger row as Settings shows it: in words, its next runs, and its few ready-made picks */
  private triggerRow(key: string, value: string): { trigger?: TriggerRow } {
    if (key === 'heartbeat.when') return { trigger: { words: timeWords(value, this.zone()), next: nextWords(value, this.zone()), presets: HEARTBEAT_PRESETS } }
    if (key === 'heartbeat.on') return { trigger: { words: eventWords(eventRules(value)), next: [], presets: NEWS_PRESETS } }
    return {}
  }

  /** the pages of every level this machine holds: Everywhere (the main machine's, which its others share), this
   *  machine, and each of its spaces. `checklist`: the HEARTBEAT.md of a level's place (its id), shown last under
   *  Autopilot */
  sections(
    devices: string[],
    machines: { name: string; state: string }[],
    plugins: SettingSection | null,
    host = 'this machine',
    spaces: string[] = [],
    name = host,
    checklist?: (place: string) => string,
    pushWarnings: string[] = [],
  ): SettingSection[] {
    accounts()
    const levels: { l: Level; id: string }[] = [{ l: 'all', id: 'all' }, { l: 'machine', id: `m:${host}` }, ...spaces.map((space) => ({ l: { space } as Level, id: `p:${host}:${space}` }))]
    const fromName = (f: LevelKind | 'default') => (f === 'machine' ? name : 'Everywhere')
    // a value that reads another key's at this same level is this space's, not Everywhere's
    const fromPeer = (f: LevelKind | 'default') => (f === 'space' ? 'this space' : fromName(f))
    const above = (l: Level): Level | null => (l === 'all' ? null : l === 'machine' ? 'all' : 'machine')
    const rows = (s: Section, l: Level) => {
      // the words each row of How tasks work adds to a brief, as its Settings block has them at this level
      const told = s.told ? settingsLines('<id>', { ways: this.waysAt(l), reviewer: this.harnessAt('reviewer', l), fallback: this.reviewerBackupsAt(l), by: this.setByAt(l) }) : []
      const text = (said: Said) => told.find((x) => x.said === said)?.text
      const lines: Record<string, string | undefined> = s.told
        ? {
            'brief.review': text('review'),
            'reviewer.agent': text('reviewer'),
            ...Object.fromEntries(REVIEWER_BACKUP_KEYS.map((k) => [k, text('reviewer')])),
            'review.mustFix': text('mustFix'),
            'review.rounds': text('rounds'),
            'brief.merge': text('merge'),
          }
        : {}
      return s.rows
        .filter((r) => levelsOf(r.key).includes(kindOfLevel(l)))
        .map((r) => {
          if (r.key === 'alerts')
            return {
              ...r,
              value: devices.length ? devices.join(', ') : 'No device yet',
              warn: pushWarnings.length
                ? `${pushWarnings.length} device${pushWarnings.length === 1 ? '' : 's'} could not receive the last alert.\n${pushWarnings.slice(0, 3).join('\n')}${pushWarnings.length > 3 ? '\nMore details: shepherdr doctor' : ''}`
                : undefined,
            }
          const p = this.pick(r.key, l)
          // its value as it is read: a backup's own key at default reads the tasks' pair's (readAt), and says so
          const read = this.readAt(r.key, l)
          const here = p.from === kindOfLevel(l)
          const up = above(l)
          // set here: what a reset goes back to; not set here: where its value comes from
          const back = up ? this.resetTo(r.key, l, up) : { value: defaultOf(r.key) ?? '', from: 'default' as const }
          const warn = this.modelProblem(r.key, read, l)
          const hostWarn = r.key === 'app.hosts' && !read.value.trim() ? 'Only the loopback page works until this is set. On this machine run: shepherdr set app.hosts <host>.' : undefined
          return {
            ...agentRow(
              { ...r, value: read.value },
              (k) => this.readAt(k, l).value,
              (kind) => this.picksAt(kind),
            ),
            ...(lines[r.key] ? { line: lines[r.key] } : {}),
            ...this.triggerRow(r.key, p.value),
            ...(here
              ? { inherits: { value: back.value, from: back.from === 'default' && l === 'all' ? 'Default' : fromPeer(back.from) } }
              : l === 'all'
                ? {}
                : { from: read.follows ? `the tasks' backup (${fromPeer(read.from)})` : fromName(read.from) }),
            ...(warn ? { warn } : hostWarn ? { warn: hostWarn } : {}),
          }
        })
    }
    const note = (s: Section, l: Level) =>
      s.name === 'Private instructions'
        ? {
            noteTitle: 'When rules take effect',
            note: 'Used at the next start or restart. Saving leaves running agents alone. A resumed session may remember old rules: the new snapshot replaces those private rules. Task agents pass the reviewer snapshot from their own latest start to each review; restart the task agent to refresh it.',
          }
        : s.name === 'How tasks work'
          ? { note: settingsBlock('<id>', { ways: this.waysAt(l), reviewer: this.harnessAt('reviewer', l), fallback: this.reviewerBackupsAt(l), by: this.setByAt(l) }) }
          : s.name === AUTOPILOT
            ? autopilotNote()
            : s.name === 'Machine'
              ? machineNote(this.machine(l === 'all' ? 'all' : 'machine'))
              : {}
    // each space's own HEARTBEAT.md, after the heartbeat's rows: a file, not a default its levels pass down
    const withChecklist = (s: Section, list: SettingSection['rows'], id: string): SettingSection['rows'] =>
      s.name === AUTOPILOT && checklist && id.startsWith('p:') ? [...list, { label: 'Checklist', key: 'heartbeat.md', value: checklist(id), doc: true }] : list
    return [
      ...levels.flatMap(({ l, id }) =>
        CATALOG.filter((s) => !s.matrix && (s.levels ?? ['all', 'machine', 'space']).includes(kindOfLevel(l))).map((s) => ({
          name: s.name,
          about: s.about,
          rows: withChecklist(s, rows(s, l), id),
          ...note(s, l),
          level: id,
          ...(s.levels?.length === 1 ? { global: true } : {}),
          ...(s.told || s.prompt ? { told: true } : {}),
          ...(l === 'all' ? {} : { machine: host }),
        })),
      ),
      ...(plugins ? [plugins] : []),
      { name: 'Machines', about: 'Every machine Shepherdr reaches, and how it is now.', rows: machines.map((m) => ({ label: m.name, key: '', value: m.state, fixed: true })) },
    ]
  }
}

/** the old heartbeat interval and quiet hours of each level, as one time rule there, filled in with what the levels
 *  above it set (a space's quiet hours keep Everywhere's 45 minutes); in place, before upgrade() reads each level */
function heartbeats(above: Values[], spaces: Values[]) {
  const KEYS = ['heartbeat.every', 'heartbeat.quiet']
  const chain = (levels: Values[]) => {
    const own = levels.at(-1)!
    if (!KEYS.some((k) => own[k]) || own['heartbeat.when']) return
    const of = (k: string) => [...levels].reverse().find((l) => l[k])?.[k]
    own['heartbeat.every'] ??= of('heartbeat.every') ?? '30 min'
    own['heartbeat.quiet'] ??= of('heartbeat.quiet') ?? 'off'
  }
  chain([above[0]])
  chain(above)
  for (const sp of spaces) if (sp) chain([...above, sp])
}

/** an old heartbeat interval ("30 min", "off") and quiet hours ("22:00-07:00") as a time rule: every so often, in the
 *  whole hours outside the quiet ones */
function fromEvery(every: string, quiet: string): string | undefined {
  if (every.trim().toLowerCase() === 'off') return 'off'
  const n = Number.parseInt(every, 10)
  if (!Number.isFinite(n) || n < 1) return undefined
  const q = quiet.match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/)
  const [from, to] = q ? [+q[1] * 60 + +q[2], +q[3] * 60 + +q[4]] : [0, 0]
  const isQuiet = (t: number) => (from <= to ? t >= from && t < to : t >= from || t < to)
  // an hour with any quiet minute in it is left out: never a heartbeat in quiet hours
  const hours = Array.from({ length: 24 }, (_, h) => h).filter((h) => !q || !Array.from({ length: 60 }, (_, m) => h * 60 + m).some(isQuiet))
  try {
    return timeRule(`FREQ=MINUTELY;INTERVAL=${n}${q && hours.length ? `;BYHOUR=${hours.join(',')}` : ''}`)
  } catch {
    return undefined
  }
}

/** what Autopilot does on its own, and never does, as the human reads it under its Settings; coordinators read the
 *  same rules in their skill (skill/shepherdr-coordinator) */
const AUTOPILOT_DOES = [
  'Goes through its HEARTBEAT.md each heartbeat while idle (a space with nothing to act on is skipped), and says nothing when nothing needs it',
  "Answers task agents' questions it can answer from the brief or the space",
  'Has conflicts rebased and failed checks fixed',
  'Starts queued tasks and closes tasks whose work is over',
  'Adds small follow-up fix tasks for what reviews, proofs or a red main found',
  'Switches itself off and tells you why when things keep breaking',
]
const AUTOPILOT_NEVER = ['Deletes tasks', 'Changes Settings', 'Starts work nobody asked for', 'Force-pushes', 'Merges past a brief\'s "ask me first"']

/** under Autopilot's rows: what it does on its own, and never does */
export const autopilotNote = () => ({
  noteTitle: 'On its own it',
  note: `${AUTOPILOT_DOES.map((x) => `- ${x}`).join('\n')}\n\nIt never ${AUTOPILOT_NEVER.map((x) => x.charAt(0).toLowerCase() + x.slice(1))
    .join(', ')
    .replace(/, ([^,]+)$/, ' or $1')}.`,
})

/** under a machine's rows: why the defaults are what they are, in this machine's own numbers */
export function machineNote(l: MachineLimits, cores = cpus().length, memGb = Math.round(totalmem() / 2 ** 30)) {
  const load = (x: number | null) => (x === null ? 'off' : `${+(x * cores).toFixed(1)}`)
  const gb = (pct: number | null) => (pct === null ? 'off' : `${Math.round((memGb * pct) / 100)} GB`)
  const now = [
    // 0 tasks is a limit of its own: none starts here (its own words, not "while 0 are at work")
    l.max === 0
      ? 'No task starts on this machine: its Max tasks is 0.'
      : l.max !== null || l.startLoad !== null
        ? `New tasks wait${l.max !== null ? ` while ${l.max} are at work` : ''}${l.max !== null && l.startLoad !== null ? ', or' : ''}${l.startLoad !== null ? ` while the load is over ${load(l.startLoad)}` : ''}${l.startMemory !== null ? ` or over ${gb(l.startMemory)} of memory is in use` : ''}.`
        : '',
    `Its coordinator hears when the load stays over ${load(l.alertLoad)} for 2 minutes, memory passes ${gb(l.alertMemory)}, home or /tmp is over ${l.alertDisk === null ? 'off' : `${l.alertDisk}%`} full${l.alertHerdr ? ', or herdr stops answering' : ''}.`,
  ].filter(Boolean)
  return {
    noteTitle: 'Why these defaults',
    note: [
      `This machine has ${cores} cores and ${memGb} GB of memory. ${now.join(' ')}`,
      '',
      '- 10 tasks at once: each task spends most of its time waiting on its model, and the tests it may run keep to a fraction of the cores at the lowest priority; past about 10 they start to slow each other down.',
      '- Load 1× cores to start: every core is busy then, so one more task only slows the rest.',
      "- Memory 80% to start: room for a test run's peak before the machine starts killing processes.",
      "- Load 1.5× cores for 2 minutes to alert: half again more work than cores, for longer than one test run's spike.",
      '- Memory and disk 90% to alert: close enough to full that something will soon fail.',
      '',
      'Waiting tasks show as Queued and start by themselves, oldest first; while load counts, one at a time, 30 seconds apart, so each one shows in the load. Only working tasks count. Shepherdr never pauses a running task: when told, the coordinator decides.',
    ].join('\n'),
  }
}

/** why a value can't be set, or nothing */
export function refuse(key: string, value: string): string | undefined {
  accounts()
  if (key.endsWith('.instructions') && (value.length > 16000 || value.includes('\0'))) return 'Use at most 16,000 characters, without null characters. Keep secrets in Secrets.'
  const cli = key === 'task.agent' || key === 'coordinator.agent' || (isFallback(key) && value.trim().toLowerCase() !== 'off')
  if (cli && !kindOf(value)) return `${value} is not an agent herdr can start.`
  // a level's chain: its primary is Same as Normal or a CLI, its backups off or a CLI (a task's: one herdr can start, a reviewer's: one Shepherdr runs headless)
  const level = levelKeyOf(key)
  if (level?.what === 'cli') {
    const free = level.n === 0 ? isSame(value) : value.trim().toLowerCase() === 'off'
    const none = level.n === 0 ? SAME_AS_NORMAL : 'off'
    if (!free && level.role === 'task' && !kindOf(value)) return `${value} is not an agent herdr can start. Pick ${none} or one of: ${CHAT_CLIS.join(' · ')}.`
    if (!free && level.role === 'reviewer' && !REVIEWERS.includes(CLI_NAME[kindOf(value) ?? ''] ?? '')) return `Pick one of: ${none} · ${REVIEWERS.join(' · ')}.`
  }
  if (key === 'reviewer.agent' && !REVIEWERS.includes(CLI_NAME[kindOf(value) ?? ''] ?? '')) return `Pick one of: ${REVIEWERS.join(' · ')}.`
  // a backup reviewer: one of the reviewer CLIs, or off (there is none)
  if (REVIEWER_BACKUP_KEYS.includes(key) && value.trim().toLowerCase() !== 'off' && !REVIEWERS.includes(CLI_NAME[kindOf(value) ?? ''] ?? '')) return `Pick one of: off · ${REVIEWERS.join(' · ')}.`
  // the advisor and its backup: off, or one of the CLIs Shepherdr runs headless
  if (ADVISOR_CLI_KEYS.includes(key) && value.trim().toLowerCase() !== 'off' && !REVIEWERS.includes(CLI_NAME[kindOf(value) ?? ''] ?? '')) return `Pick one of: off · ${REVIEWERS.join(' · ')}.`
  if (pairOfKey(key)?.what === 'model' && !/^[\w.:/@[\] -]+$/.test(value.trim())) return 'Write a model id like claude-opus-5-5, or default.'
  const num = numOf(key)
  if (key === 'heartbeat.when' || key === 'heartbeat.on') {
    try {
      if (key === 'heartbeat.when') timeRule(value)
      else eventRules(value)
    } catch (e) {
      return (e as Error).message
    }
  }
  if (key === 'models.maxAtOnce') {
    const p = parseMaxAtOnce(value)
    if (!p.ok) return p.error
  }
  if (key === MIN_PRIORITY_KEY) {
    const p = parseMinPriority(value)
    if (!p.ok) return p.error
  }
  if (key === TIERS_KEY) {
    const p = parseTiers(value)
    if (!p.ok) return p.error
  }
  if (key === POLICY_ADMIT_KEY) {
    const p = parseAdmit(value)
    if (!p.ok) return p.error
  }
  if (key === POLICY_ORDER_KEY) {
    const p = parseOrder(value)
    if (!p.ok) return p.error
  }
  // a space's extra launch flags (SHEP-266): checked against that CLI at set time, like a task's --flags. An empty
  // value goes back to the level above; "none"/"default" mean no flags / this CLI's own. refuse is sync, as is flags.ts.
  const extraFlags = /^tasks\.(claude|codex|pi|opencode|agy)_flags$/.exec(key)
  if (extraFlags && value.trim()) {
    const v = value.trim()
    if (!/^(none|default)$/i.test(v)) {
      try {
        parseFlags(extraFlags[1], v)
      } catch (e) {
        return (e as Error).message
      }
    }
  }
  // the host rules file: an absolute path (or none), read where the agent runs, so no ~ or relative path means anything
  if (key === 'tasks.hostRules') {
    const v = value.trim()
    if (v && !/^(none|off|default)$/i.test(v) && (!v.startsWith('/') || v.length > 4096 || v.includes('\0'))) return 'Write the absolute path of a text file (/home/you/host-rules.md), or none.'
  }
  // the instruction files and the host rules file by model: entries of pattern=value, read as models.maxAtOnce reads its patterns
  if (key === 'tasks.contextFilesByModel') {
    const p = parseContextFilesByModel(value)
    if (!p.ok) return p.error
  }
  if (key === 'tasks.hostRulesByModel') {
    const p = parseHostRulesByModel(value)
    if (!p.ok) return p.error
  }
  if (SCOPE_KEYS.includes(key)) {
    try {
      scopePatterns(value)
    } catch (e) {
      return (e as Error).message
    }
  }
  if (key === 'time.zone' && !validZone(value.trim())) return `${value} is no time zone: write one like Europe/Stockholm.`
  const options = ROW_OF.get(key)?.options
  // a dictation language by name or by its whisper code (es, pt): whisper knows more of them than Settings lists
  if (key === 'dictate.language' && !options?.includes(value) && !/^(auto|[a-z]{2,3})$/i.test(value.trim())) return 'Pick a language, or write its whisper code (en, pt, es).'
  if (num && numValue(num, value) === undefined)
    return `Write a number from ${num.min} to ${num.max}${num.step ? '' : ' (whole)'}${num.unit ? `, in ${num.unit}` : ''}${num.off ? ', or off' : num.zero ? ' (0 is off)' : ''}.`
  // an effort word is checked against the levels its model takes (unfit): OpenCode's variants are its own lowercase words
  // (thinking, none…), not LEVELS, so only a word that is not lowercase is refused here
  const variant = pairOfKey(key)?.what === 'effort' && value === value.trim().toLowerCase()
  if (options && !cli && level?.what !== 'cli' && key !== 'reviewer.agent' && !isBackupCli(key) && key !== 'alerts' && key !== 'dictate.language' && !variant && !options.includes(value))
    return `Pick one of: ${options.join(' · ')}.`
  return undefined
}

const numOf = (key: string) => ROW_OF.get(key)?.num

/** task add's --set for one task: a How tasks work key by its Settings key or its short name, and the flag of task
 *  add's own the agent and reviewer keys stand for */
const ONE_TASK: Record<string, string> = {
  review: 'brief.review',
  merge: 'brief.merge',
  mustfix: 'review.mustFix',
  'must-fix': 'review.mustFix',
  rounds: 'review.rounds',
  'review-rounds': 'review.rounds',
}
/** the backup settings one task keeps for itself, its own fallback and pair, as engine.ts cantGoOn reads them first */
const ONE_BACKUP: Record<string, string> = {
  'task.fallback': 'task.fallback',
  fallback: 'task.fallback',
  'backup.model': 'backup.model',
  'backup.effort': 'backup.effort',
  // the rest of its chain, by their own keys
  ...Object.fromEntries(EXTRA.flatMap((n) => Object.values(extraPair('task', n)).map((k) => [k.toLowerCase(), k]))),
}
/** aliases the coordinator can write in --set for a task's extra CLI flags (SHEP-266) */
const FLAG_ALIAS: Record<string, string> = { flags: 'flags', 'extra-flags': 'flags', extra_flags: 'flags' }
const FLAG_OF: Record<string, string> = {
  'task.flags': 'flags',
  'task.agent': 'agent',
  'task.model': 'model',
  'task.effort': 'effort',
  'reviewer.agent': 'reviewer',
  'reviewer.model': 'reviewer-model',
  'reviewer.effort': 'reviewer-effort',
}

/** one --set key=value: a How tasks work setting for this task as Settings keeps it, the task add flag it stands for
 *  (agent, model, effort, reviewer…), a backup value this one task keeps for itself, or why it can't be */
export function setForTask(pair: string): { key: string; value: string } | { flag: string; value: string } | { error: string } {
  const eq = pair.indexOf('=')
  const name = pair.slice(0, eq).trim()
  const value = pair
    .slice(eq + 1)
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
  const told = CATALOG.filter((x) => x.told).flatMap((x) => x.rows.map((r) => r.key))
  const short = name.toLowerCase()
  const key =
    told.find((k) => k.toLowerCase() === short) ??
    ONE_TASK[short] ??
    ONE_BACKUP[short] ??
    (FLAG_OF[`task.${short}`] && `task.${short}`) ??
    (FLAG_ALIAS[short] && 'task.flags') ??
    (short === 'reviewer' ? 'reviewer.agent' : Object.keys(FLAG_OF).find((k) => k.toLowerCase() === short))
  if (eq < 1 || !key)
    return {
      error: `--set takes key=value, a key of: ${[...told.filter((k) => !FLAG_OF[k]), ...Object.keys(ONE_BACKUP), 'agent', 'model', 'effort', 'flags', 'reviewer', 'reviewer.model', 'reviewer.effort'].join(', ')} (shepherdr show has them)`,
    }
  if (FLAG_OF[key]) return { flag: FLAG_OF[key], value }
  const err = refuse(key, value)
  if (err) return { error: `--set ${name}: ${err}` }
  const num = numOf(key)
  return { key, value: num ? numValue(num, value)! : value }
}

/** a number as it is kept ("7 days", "1.5× cores", "off"), or nothing where it is no number in range */
export function numValue(n: Num, value: string): string | undefined {
  const v = value.trim().toLowerCase()
  if (v === 'off') return n.off || n.zero ? 'off' : undefined
  // its unit (or any word of it) may follow: "13", "13 tasks", "1.5x cores", "80 %"
  const m = v.match(/^(\d+(?:[.,]\d+)?)\s*(?:[×x%]|[a-z][a-z ]*)?\s*(?:cores?)?$/)
  if (!m) return undefined
  const x = Number(m[1].replace(',', '.'))
  if (n.zero && x === 0) return 'off'
  const step = n.step ?? 1
  if (x < n.min || x > n.max || Math.abs(Math.round(x / step) * step - x) > 1e-9) return undefined
  const unit = x === 1 && n.one ? n.one : n.unit
  return unit ? `${x}${unit.startsWith('×') || unit === '%' ? '' : ' '}${unit}` : String(x)
}

/** A repository's own destination; it has no machine or Everywhere fallback. */
export const repositorySection = (level: string, machine: string, base: string): SettingSection => ({
  name: 'Repository',
  machine,
  level,
  rows: [{ key: 'space.base', label: 'Base branch', value: base, text: true, hint: 'New tasks start from and merge into this branch. Existing tasks keep their target.' }],
})
