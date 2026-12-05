// Settings → Models → Summary: where the work runs, per provider and per model, and the warnings about it. The configured
// numbers come from the same settings the table reads (its slots, read at each space's own level, so a backup that
// inherits counts where it runs); what runs and waits now comes from the agents and the tasks as the live source has
// them; the usage and the run-outs from the ledger (usage-ledger.ts). Nothing is stored here: a read of the state, with
// `now` as a parameter so a test gives it the clock it needs. A provider's quota is its last good read (the ledger holds
// it, quotas.ts sets it), or OpenCode Go's estimate built for this look; the warning share and each read's state come in
// with the input (quota), and a window at or over the share is a warning here.

import { harnessGroups, inHarness } from '../../shared/harness.ts'
import { keptFor, keptLevelWords } from '../../shared/kept-models.ts'
import { blockIn, type MaxEntry, NO_MODELS, parseMaxAtOnce, UNAVAILABLE, unblockInfo } from '../../shared/model-caps.ts'
import { refillMoment, shareOf, windowLive } from '../../shared/quota-words.ts'
import type {
  MatrixRole,
  ModelsSummary,
  QuotaFigure,
  QuotaRead,
  QuotaWindow,
  SummaryAtOnce,
  SummaryConfigured,
  SummaryModel,
  SummaryNow,
  SummaryProvider,
  SummaryRow,
  SummaryRunOuts,
  SummarySpaceCap,
  SummarySpaceUsage,
  SummaryUsage,
  SummaryWarning,
} from '../../shared/types.ts'
import { accountIds, accountOf } from './cli-accounts.ts'
import { covers } from './engine/choose.ts'
import type { Harness } from './engine/engine.ts'
import { excludedKey, findModel, modelsOf, noModels, noModelsKey, notOffered, SCOPED_CLIS, scopeKeyOf, scopeView } from './models.ts'
import { placeId } from './places.ts'
import type { QuotaHold, SwitchLast } from './quota-switch.ts'
import { type Chain, kindOf, type Level, rolePairs, type Settings } from './settings.ts'
import { HOUR, harnessOf, modelKey, modelOf, providerOf, providerPart, type RunOut, type RunRole, type UsageLedger, type UsageTotals } from './usage-ledger.ts'

/** a provider in words: a single-account CLI's is its harness's name; a pi or OpenCode provider's is its own name where the
 *  map below has one, else its id title-cased (see titled) */
export const providerName = (provider: string) =>
  provider.includes('.') ? (Object.hasOwn(NAMES, providerPart(provider)) ? NAMES[providerPart(provider)]! : titled(providerPart(provider))) : harnessName(provider)

/** a CLI (harness) in words: Claude Code (plus its configured accounts), Codex and Antigravity are single-account; pi and OpenCode run several providers */
export const harnessName = (harness: string) => accountOf(harness)?.label ?? (Object.hasOwn(HARNESS_NAMES, harness) ? HARNESS_NAMES[harness]! : titled(harness))

/** a provider named outside its harness's group: "pi · Spark (local)", "Claude Code" for the single-account CLI (inHarness) */
export const providerWords = (provider: string) => inHarness(harnessName(harnessOf(provider)), providerName(provider))
/** a model key named outside its group: its provider's words, then the model's ("pi · Spark (local) · qwen…") */
export const keyWords = (key: string) => `${providerWords(providerOf(key))} · ${labelOf(key)}`
/** a pattern that names a provider or a model key, in words (providerWords, keyWords) */
export const patternName = (pattern: string) => (pattern.includes('/') ? keyWords(pattern) : providerWords(pattern))

/** whether a provider is one of this machine's own model servers (by its part after the harness) */
export const isLocal = (provider: string) => LOCAL.has(providerPart(provider))

/** the words an id's fallback name upper-cases: a provider's own acronyms (amd-tokenlab is "AMD Tokenlab") */
const ACRONYMS = new Set(['AI', 'AMD', 'API', 'GPU', 'LLM', 'NVIDIA'])
/** an id in words, for a provider that has no name in the map: its words split on - and _, each capitalised, the
 *  acronyms above upper-cased ("nvidia-cloud_api" is "NVIDIA Cloud API") */
export const titled = (id: string) =>
  id
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => (ACRONYMS.has(w.toUpperCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')

/** the model keys each CLI's own list offers on this machine: pi's (scoped by its enabledModels), OpenCode's, and the
 *  catalogs of Claude Code and Codex. A provider that nothing uses yet is listed from these */
function offeredKeys(): string[] {
  return ['claude', ...accountIds(), 'codex', 'pi', 'opencode', 'agy'].flatMap((kind) => (modelsOf(kind)?.models ?? []).map((m) => keyOf(kind, m.id)))
}

/** a model a cap names, as the key its CLI offers: models.maxAtOnce writes its patterns lowercase, and the providers' list
 *  names its models its own way (Qwen3.8-27B); the same model must not appear twice under a provider. A model the CLI does
 *  not list keeps the pattern as it is */
function cappedKey(pattern: string): string {
  const harness = harnessOf(providerOf(pattern))
  const model = modelOf(pattern)
  const found = model && findModel(harness, model)
  return found ? modelKey(harness, found.id) : pattern
}

/** the model servers with no quota, only shared, so a warning about quota skips them: the operator's own machines, and
 *  the local servers OpenCode has a provider for (LM Studio and Ollama on this machine, 127.0.0.1) */
export const LOCAL = new Set(['spark', 'radeon', 'avell', 'dell', 'lmstudio', 'ollama'])

/** a CLI in words, for the CLIs that run one account's models (claude, codex, agy) and the two that run several (pi, OpenCode) */
const HARNESS_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity', pi: 'pi', opencode: 'OpenCode' }

/** a pi or OpenCode provider in words, by its part after the harness (the others show their id): OpenCode's Zen models are
 *  opencode, its NVIDIA endpoints nvidia, and lmstudio and ollama its local servers */
const NAMES: Record<string, string> = {
  anthropic: 'Anthropic API',
  openai: 'OpenAI API',
  'opencode-go': 'OpenCode Go',
  opencode: 'OpenCode Zen (free)',
  nvidia: 'NVIDIA API',
  'amd-tokenlab': 'AMD TokenLab',
  commandcode: 'Command Code',
  openrouter: 'OpenRouter',
  spark: 'Spark (local)',
  radeon: 'Radeon (local)',
  avell: 'Avell (local)',
  dell: 'Dell (local)',
  lmstudio: 'LM Studio (local)',
  ollama: 'Ollama (local)',
}

const TITLE: Record<MatrixRole, string> = { task: 'Tasks', coordinator: 'Coordinators', reviewer: 'Reviewer', advisor: 'Advisor' }
const WINDOWS = { h5: 5 * HOUR, h24: 24 * HOUR, d7: 7 * 24 * HOUR } as const
const WEEK = 7 * 24 * HOUR
/** this many run-outs in a week is a pattern, not an accident */
const PATTERN = 2

/** a slot of the table as the settings read it at one space: its role, its primary (n 0) or backup, and its model key */
export interface ConfRec {
  key: string
  role: MatrixRole
  n: number
  space: string
  spaceKey: string
}
/** an agent of this machine: its chat, its CLI and model, and its herdr status ('gone': no pane) */
export interface LiveAgent {
  key: string
  kind: string
  model?: string
  status: string
}
/** a task, as its waiting and its agents show: its status, where it lives, and the CLI and model its agent and its
 *  reviewer start on. `id` and `space` join a chat's rolling usage to the space whose line it belongs on. */
export interface TaskFact {
  status: string
  id?: string
  space?: string
  agent?: Harness
  reviewer?: Harness
}

/** the quota side of the summary (quotas.ts): the figures built for this look, each read's state, and the warning share */
export interface QuotaInput {
  figures: Record<string, QuotaFigure>
  reads: Record<string, QuotaRead>
  /** the share of a window at which it warns, in percent; none when off */
  alertAt?: number
}

export interface SummaryInput {
  now: number
  settings: Settings
  /** this machine's host (the table's row ids are built from it) */
  host: string
  /** the places this machine's table lists: the home space (~) and each space, by the name the sidebar gives it */
  spaces: { key: string; name: string }[]
  /** the row ids the table has (placeId.space and placeId.machine), so a warning's button can open the cell */
  rows: string[]
  usage: UsageLedger
  agents: LiveAgent[]
  tasks: TaskFact[]
  /** the outages the return watch has open (no back yet) or has seen answer (back, or a probe's ok: when), by the
   *  primary's model key, with the reset the provider named for its run-out (source.ts outNow reads it the same way) */
  watch: { key: string; back?: number; ok?: number; resetAt?: number; at?: number }[]
  /** the quota figures and reads (quotas.ts); none in a test that has no quota side */
  quota?: QuotaInput
  /** the runs that count toward models.maxAtOnce now (engine.runs): the model key each runs on, and its space's key */
  runs?: RunOn[]
  /** the entry that holds each task now waiting for a model's cap, by its name (the model key or the provider) */
  heldBy?: string[]
  /** how many tasks are held for room now (the Queue tab's number) */
  held?: number
  /** whether a model key's provider is at or past the quota switch point of a space now (source.ts quotaAt: the space's own
   *  threshold, else the machine's or Everywhere's), and what a chain does where that alone holds every entry of it */
  quotaHold?: (key: string, spaceKey: string) => QuotaHold | undefined
  quotaLast?: (spaceKey: string) => SwitchLast
  /** providers to show even when nothing else names them (a provider a models.maxAtOnce entry caps, with no agent yet) */
  providers?: string[]
  /** the models.maxAtOnce patterns (entryPatterns): one that names a model (no glob) lists that model with its cap, even where
   *  the menus filter it out (opencode.models) and nothing uses it yet */
  capped?: string[]
}

export { shareOf }

/** a run that counts toward models.maxAtOnce now: the model key it runs on, and the key of its space ('~': the home space) */
export interface RunOn {
  key: string
  space: string
}

/** a moment in words, in this machine's time: "Fri 3:00 PM" */
export const clock = (at: number) => new Date(at).toLocaleString('en', { weekday: 'short', hour: 'numeric', minute: '2-digit' })

/** a model key's model in words: its name in the CLI's own list, or its id */
export function labelOf(key: string): string {
  const provider = providerOf(key)
  const harness = harnessOf(provider)
  const part = providerPart(provider)
  const model = modelOf(key)
  // a CLI's own default model is not named in its log: the harness's name says which one it is
  if (model === 'unknown') return `${harnessName(harness)} default`
  // pi's and OpenCode's own lists name their models with the provider in front: under the provider's row, that part is said
  // already. A model Claude Code, Codex or agy names is the CLI's own word
  const multi = harness === 'pi' || harness === 'opencode'
  const full = `${part}/${model}`
  const listed = multi ? (findModel('opencode', full)?.label ?? findModel('pi', full)?.label) : findModel(harness, model)?.label
  const label = listed ?? (model || key)
  return label.startsWith(`${part}/`) ? label.slice(part.length + 1) : label
}

/** a CLI's value (Settings' words, or a harness's model) as the model key it runs: the CLI's default model where it says
 *  default, the id the CLI's list has for a name it knows */
export function keyOf(kind: string, value?: string): string {
  const v = (value ?? '').trim()
  const id = !v || v.toLowerCase() === 'default' ? (modelsOf(kind)?.default ?? 'default') : (findModel(kind, v)?.id ?? v)
  return modelKey(kind, id)
}

/** the role a chat plays: a task's agent or its reviewer, else a coordinator (a place's chat) */
export const roleOfChat = (key: string): RunRole => (key.endsWith('/Reviewer') ? 'reviewer' : key.includes('/') ? 'task' : 'coordinator')

/** the table's roles, and the Settings chain each one's slots are read from */
const CHAIN: Record<MatrixRole, Chain> = { task: 'task', coordinator: 'coordinator', reviewer: 'reviewer', advisor: 'advisor' }

/** every slot of the table as the settings read it at each space: the configured counts and the warnings read these. A
 *  backup that follows its primary's model, or names one its CLI lacks, reads what the harness would start it on
 *  (Settings.modelOf), not the word written */
export function configuredOf(s: Settings, spaces: { key: string; name: string }[]): ConfRec[] {
  const places = spaces.length ? spaces : [{ key: '~', name: 'home' }]
  const out: ConfRec[] = []
  for (const sp of places) {
    const level: Level = { space: sp.key }
    for (const role of Object.keys(CHAIN) as MatrixRole[]) {
      rolePairs(CHAIN[role]).forEach((pair, n) => {
        const kind = kindOf(s.readAt(pair.cli, level).value)
        if (!kind) return
        out.push({ key: keyOf(kind, s.modelOf(pair.name, kind, sp.key).model), role, n, space: sp.name, spaceKey: sp.key })
      })
    }
  }
  return out
}

const sumUsage = (list: UsageTotals[]): SummaryUsage => {
  const t: SummaryUsage = { tokens: 0, calls: 0 }
  for (const x of list) {
    t.tokens += x.tokens
    t.calls += x.calls
    if (x.cost !== undefined) t.cost = (t.cost ?? 0) + x.cost
  }
  return t
}

/** one row (a provider's, or a model's): what matches it, counted */
function rowOf(
  f: SummaryInput,
  matches: (k: string) => boolean,
  conf: ConfRec[],
  watch: { key: string; back?: number; ok?: number; resetAt?: number; at?: number }[],
  provider: string,
  model?: string,
): SummaryRow {
  const now = f.now
  const atOnce = atOnceOf(f, provider, model)
  const c: SummaryConfigured = { primary: 0, backup: 0, roles: {}, spaces: {} }
  for (const x of conf) {
    if (!matches(x.key)) continue
    if (x.n === 0) c.primary++
    else c.backup++
    c.roles[x.role] = (c.roles[x.role] ?? 0) + 1
    c.spaces[x.space] = (c.spaces[x.space] ?? 0) + 1
  }
  const n: SummaryNow = { agents: 0, working: 0, roles: {}, starts: 0, reviews: 0 }
  for (const a of f.agents) {
    if (a.status === 'gone' || !matches(keyOf(a.kind, a.model))) continue
    n.agents++
    if (a.status === 'working') n.working++
    const role = roleOfChat(a.key)
    n.roles[role] = (n.roles[role] ?? 0) + 1
  }
  for (const t of f.tasks) {
    if (t.agent && ['todo', 'queued', 'scheduled'].includes(t.status) && matches(keyOf(t.agent.kind, t.agent.model))) n.starts++
    if (t.reviewer && t.status !== 'done' && matches(keyOf(t.reviewer.kind, t.reviewer.model))) n.reviews++
  }
  const from = (w: number) => f.usage.byKey(now - w)
  const usage = { h5: sumUsage(keysOf(from(WINDOWS.h5), matches)), h24: sumUsage(keysOf(from(WINDOWS.h24), matches)), d7: sumUsage(keysOf(from(WINDOWS.d7), matches)) }
  // an outage the primary answered (back, or a probe's ok that no cut on it since has cleared) is over for new starts
  // too (source.ts outNow), while the chats still on the backup go back. The row must not say it is out while they do.
  const answered = (w: { back?: number; ok?: number }) => w.back ?? w.ok
  const backAt = watch.filter((w) => matches(w.key) && answered(w) !== undefined).reduce((a, w) => Math.max(a, answered(w)!), 0) || undefined
  // an outage whose run-out named a reset that has come is over for new starts too, and the row says what they read
  const openWatch = watch.some((w) => matches(w.key) && answered(w) === undefined && !(w.resetAt !== undefined && w.resetAt <= now))
  const runs = f.usage.runOuts(matches)
  const inWeek = runs.filter((r) => r.at >= now - WEEK)
  const st = f.usage.outOf(provider, now, backAt, model)
  const last = st.last ?? runs.at(-1)
  const runOuts: SummaryRunOuts = {
    count7d: inWeek.length,
    out: st.out || openWatch,
    ...(last ? { last: lastOf(last) } : {}),
    ...(st.out && st.last?.resetAt !== undefined ? { until: st.last.resetAt } : {}),
  }
  return { configured: c, now: n, usage: { h5: usage.h5, h24: usage.h24, d7: usage.d7 }, runOuts, atOnce }
}

/** whether a row has anything in use: a slot, an agent or a task that waits on it, a run in the week, a run-out in the
 *  week or out now, or a cap of its own or a space's sub-limit. A provider's cap is its own row's, so a model under it
 *  is not in use by it (a model's `via` entry does not count) */
const inUse = (r: SummaryRow) =>
  r.configured.primary + r.configured.backup > 0 ||
  r.now.agents + r.now.starts + r.now.reviews > 0 ||
  r.usage.d7.calls > 0 ||
  r.runOuts.count7d > 0 ||
  r.runOuts.out ||
  r.atOnce.now > 0 ||
  r.atOnce.held > 0 ||
  r.atOnce.own !== undefined ||
  (r.atOnce.spaces?.length ?? 0) > 0

/** the cap of a row, as models.maxAtOnce sets it at this machine or Everywhere (this machine's text when it sets one,
 *  else Everywhere's): the entries, and the level the one that holds the row came from */
export function capsOf(s: Settings): { entries: MaxEntry[]; from: 'all' | 'machine' } {
  const pick = s.pick('models.maxAtOnce', 'machine')
  const p = parseMaxAtOnce(pick.value)
  return { entries: p.ok ? p.entries : [], from: pick.from === 'machine' ? 'machine' : 'all' }
}

/** what a provider row or a model row counts toward its cap now, its own entry, the provider's that also holds a model,
 *  the sub-limits its spaces set for it, and the tasks waiting for it. A provider row counts every agent of its provider; a
 *  model row its own agents */
function atOnceOf(f: SummaryInput, provider: string, model?: string): SummaryAtOnce {
  const { entries, from } = capsOf(f.settings)
  const runs = f.runs ?? []
  // a cap's pattern is lowercase (parseMaxAtOnce), as the engine matches a key: a model id with capitals is capped by its lowercase
  const key = (model ?? provider).toLowerCase()
  const counted = model === undefined ? runs.filter((r) => providerOf(r.key) === provider) : runs.filter((r) => r.key === model)
  const own = entries.find((e) => e.pattern === key)
  const via = model !== undefined ? entries.find((e) => e.pattern === providerOf(key) && !e.pattern.includes('/')) : undefined
  const held = (f.heldBy ?? []).filter((p) => p === key).length
  // a space's own text sets its sub-limits: the entry for this row, counting the runs of that space it covers
  const spaces = f.spaces.flatMap((sp): SummarySpaceCap[] => {
    const pick = f.settings.pick('models.maxAtOnce', { space: sp.key })
    const p = pick.from === 'space' ? parseMaxAtOnce(pick.value) : undefined
    const e = p?.ok ? p.entries.find((x) => x.pattern === key) : undefined
    return e
      ? [
          {
            key: sp.key,
            name: sp.name,
            max: e.max,
            now: runs.filter((r) => r.space === sp.key && covers(key, r.key)).length,
            ...(e.max === 0 ? { block: unblockInfo(e, { scope: 'space', at: sp.name, space: sp.key }, key, p?.ok ? p.entries : []) } : {}),
          },
        ]
      : []
  })
  // the row is blocked (a 0 of its own, or its provider's holding it): what blocks it and where it is set, for its Unblock
  const blocked = blockIn(entries, [], key)
  return {
    now: counted.length,
    ...(own ? { own: { pattern: own.pattern, max: own.max, from } } : {}),
    ...(via ? { via: { pattern: via.pattern, max: via.max, from } } : {}),
    ...(blocked ? { block: unblockInfo(blocked.entry, { scope: from, at: from === 'machine' ? 'this machine' : 'Everywhere' }, key, entries) } : {}),
    ...(spaces.length ? { spaces } : {}),
    held,
  }
}

const lastOf = (r: RunOut): NonNullable<SummaryRunOuts['last']> => ({
  at: r.at,
  reason: r.reason,
  model: r.key,
  chat: r.chat,
  role: r.role,
  ...(r.reset !== undefined ? { reset: r.reset } : {}),
  ...(r.resetAt !== undefined ? { resetAt: r.resetAt } : {}),
})

/** the usage of the keys matching `matches`, as the totals a window has */
const keysOf = (byKey: Map<string, UsageTotals>, matches: (k: string) => boolean): UsageTotals[] => [...byKey].filter(([k]) => matches(k)).map(([, t]) => t)

/** the per-space lines: each chat's rolling total joined to the space that owns it. A task's agent or reviewer chat is
 *  `<ID>/Agent` or `<ID>/Reviewer`, and its record names the space; a coordinator's is `p:<host>:<space>` (home's `~`).
 *  Chats of tasks no longer in the list, and another machine's coordinators, have no line here. The totals come from
 *  the ledger's small per-chat map, read in memory: this adds no store and no write to the hourly rollups. */
export function spaceUsageOf(f: SummaryInput): SummarySpaceUsage[] {
  const taskSpace = new Map<string, string>()
  for (const t of f.tasks) if (t.id !== undefined) taskSpace.set(t.id, t.space ?? '~')
  const totals = new Map<string, UsageTotals>()
  const add = (space: string, u: UsageTotals) => {
    const t = totals.get(space) ?? { tokens: 0, calls: 0 }
    t.tokens += u.tokens
    t.calls += u.calls
    if (u.cost !== undefined) t.cost = (t.cost ?? 0) + u.cost
    totals.set(space, t)
  }
  const prefix = `p:${f.host}:`
  for (const [chat, u] of f.usage.allChats()) {
    const slash = chat.indexOf('/')
    const id = slash < 0 ? undefined : chat.slice(0, slash)
    const space = id ? taskSpace.get(id) : chat.startsWith(prefix) ? chat.slice(prefix.length) : undefined
    if (space !== undefined) add(space, u)
  }
  return f.spaces.map((sp) => ({ key: sp.key, name: sp.name, ...(totals.get(sp.key) ?? { tokens: 0, calls: 0 }) }))
}

/** the summary of this machine: its providers (each with its models), and the warnings about them */
export function modelsSummary(f: SummaryInput): ModelsSummary {
  const conf = configuredOf(f.settings, f.spaces)
  const d7 = f.usage.byKey(f.now - WEEK)
  // every provider that has a slot, runs, waits, used something in the week, or ran out in it; and each provider a CLI offers
  const capped = (f.capped ?? []).filter((p) => p.includes('/') && !/[*?]/.test(p)).map(cappedKey)
  const keys = new Set<string>([
    ...conf.map((c) => c.key),
    ...f.agents.filter((a) => a.status !== 'gone').map((a) => keyOf(a.kind, a.model)),
    ...(f.runs ?? []).map((r) => r.key),
    ...d7.keys(),
    ...f.usage
      .runOuts(() => true)
      .filter((r) => r.at >= f.now - WEEK)
      .map((r) => r.key),
    ...capped,
  ])
  const offered = offeredKeys()
  const providers = [...new Set([...[...keys].map(providerOf), ...(f.providers ?? []), ...offered.map(providerOf)])]
  const totalDay = [...f.usage.byKey(f.now - 24 * HOUR).values()].reduce((n, t) => n + t.tokens, 0)
  const totalWeek = [...d7.values()].reduce((n, t) => n + t.tokens, 0)

  const rows: SummaryProvider[] = providers.map((provider) => {
    const named = [...keys].filter((k) => providerOf(k) === provider).sort()
    const row = rowOf(f, (k) => providerOf(k) === provider, conf, f.watch, provider)
    const listed = (ks: string[]): SummaryModel[] =>
      ks.map((key) => ({
        key,
        label: labelOf(key),
        ...(excludedKey(key) || notOffered(key) ? { unavailable: true as const } : {}),
        ...rowOf(f, (k) => k === key, conf, f.watch, provider, key),
      }))
    // the models a row lists: those in use, and each model its CLI offers. A provider nothing uses, or one with a cap of its
    // own, lists every model its CLI offers (with no numbers where none ran): the cap cell of each model is there to set
    // before it is used. A cap on an offered model alone puts its provider in use
    const all = listed([...new Set([...offered.filter((k) => providerOf(k) === provider), ...named])])
    const idle = !inUse(row) && !all.some(inUse)
    const whole = idle || row.atOnce.own !== undefined
    // the whole list keeps its CLI's own order (the models in use that it does not list come last); the rest are the models
    // in use, by key, as they always were
    const list = whole ? all : all.filter((m) => named.includes(m.key) || inUse(m)).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    const day = f.usage.byKey(f.now - 24 * HOUR)
    const tokens24 = keysOf(day, (k) => providerOf(k) === provider).reduce((n, t) => n + t.tokens, 0)
    const tokensWeek = keysOf(d7, (k) => providerOf(k) === provider).reduce((n, t) => n + t.tokens, 0)
    const quota: QuotaFigure | undefined = f.quota?.figures[provider] ?? f.usage.quota(provider)
    const quotaRead = f.quota?.reads[provider]
    return {
      provider,
      name: providerName(provider),
      harness: harnessOf(provider),
      harnessName: harnessName(harnessOf(provider)),
      local: isLocal(provider),
      share: { ...(totalDay ? { h24: tokens24 / totalDay } : {}), ...(totalWeek ? { d7: tokensWeek / totalWeek } : {}) },
      ...(quota ? { quota } : {}),
      ...(quotaRead ? { quotaRead } : {}),
      ...row,
      idle,
      offered: offered.filter((k) => providerOf(k) === provider).length,
      // its CLI offers no model (its list is none): no row of it is drawn, whatever it still names (shared/off-list.ts fullyOff)
      ...(noModels(harnessOf(provider)) ? { noModels: true as const } : {}),
      models: list,
    }
  })
  // the providers in use first, by the week's tokens; then those nothing uses, by name
  rows.sort((a, b) => Number(a.idle) - Number(b.idle) || b.usage.d7.tokens - a.usage.d7.tokens || a.name.localeCompare(b.name))
  const warnings = [...warningsOf(f, conf, rows), ...keptWarningsOf(f, conf), ...quotaWarningsOf(f, conf, rows), ...quotaChainWarningsOf(f, conf)]
  return {
    at: f.now,
    ...(f.usage.backfilled !== undefined ? { backfilled: f.usage.backfilled } : {}),
    providers: rows,
    spaces: spaceUsageOf(f),
    warnings,
    held: f.held ?? 0,
    caps: capsTextOf(f.settings, f.spaces, f.host),
  }
}

/** models.maxAtOnce as each level holds its own text ('' where it sets none), this machine's place a write goes to, and
 *  each space's own text with its place (the home space's is placeId.home). Shared with the matrix's chains, whose Unblock
 *  writes at the level its block is set at */
export function capsTextOf(settings: Settings, spaces: { key: string; name: string }[], host: string): ModelsSummary['caps'] {
  const own = (level: 'all' | 'machine') => {
    const pick = settings.pick('models.maxAtOnce', level === 'all' ? 'all' : 'machine')
    return pick.from === level ? pick.value : ''
  }
  const listed = spaces.map((sp) => {
    const pick = settings.pick('models.maxAtOnce', { space: sp.key })
    return { key: sp.key, name: sp.name, place: sp.key === '~' ? placeId.home(host) : placeId.space(sp.key, host), text: pick.from === 'space' ? pick.value : '' }
  })
  return { all: own('all'), machine: own('machine'), place: placeId.machine(host), spaces: listed }
}

/**
 * The models.minPriority warnings: a model kept for a level above Normal that sits in Normal's chain (Tasks or Reviewer, primary
 * or backup), where the Normal tasks that follow the chain skip it, and High's too when High follows Normal and the model is
 * kept for Critical. Each names the chain and the slot, and where to change it.
 */
function keptWarningsOf(f: SummaryInput, conf: ConfRec[]): SummaryWarning[] {
  const out: SummaryWarning[] = []
  for (const c of conf) {
    if (c.role !== 'task' && c.role !== 'reviewer') continue
    const keep = keptFor(f.settings.minPriority(c.spaceKey), c.key)
    if (!keep) continue
    // High follows Normal's chain unless it has one of its own: a model kept for Critical is in High's chain too then
    const high = keep.level === 'critical' && !f.settings.levelOwns(c.role, 'high', c.spaceKey)
    const slot = `${TITLE[c.role]} ${c.n === 0 ? 'primary' : `backup ${c.n}`}`
    out.push({
      id: `kept:${c.spaceKey}:${c.role}:${c.n}`,
      level: 'risk',
      words: `${keyWords(c.key)} is kept for ${keptLevelWords(keep.level)}, but it is ${c.space}'s ${slot} in the Normal chain${high ? ', which High follows too' : ''}: ${high ? 'Normal and High' : 'Normal'} ${c.role === 'task' ? 'tasks' : 'review rounds'} skip it and take the next backup.`,
      fix: 'Pick another model for that slot in Settings → Models → Priority, or change the models kept for a priority there.',
      go: { row: f.rows.includes(placeId.space(c.spaceKey, f.host)) ? placeId.space(c.spaceKey, f.host) : placeId.machine(f.host), slot: `${c.role}.${c.n}` },
    })
  }
  return out
}

/** the Unblock of a warning about a role whose every model a 0 blocks in a space: the entry that does it, at the level it is
 *  set at, and the caps texts the write needs — none when nothing at that level blocks the key (a model off the list, a 0
 *  met in another way) */
function warningUnblock(f: SummaryInput, sp: { spaceKey: string; space: string }, key: string): SummaryWarning['unblock'] {
  const machine = capsOf(f.settings).entries
  const own = f.settings.maxAtOnce(sp.spaceKey)
  const hit = blockIn(machine, sp.spaceKey ? own : [], key)
  if (!hit) return undefined
  const atAll = hit.scope === 'machine' && f.settings.pick('models.maxAtOnce', 'machine').from === 'all'
  return {
    ...unblockInfo(
      hit.entry,
      {
        scope: hit.scope === 'space' ? 'space' : atAll ? 'all' : 'machine',
        at: hit.scope === 'space' ? sp.space : atAll ? 'Everywhere' : 'this machine',
        ...(hit.scope === 'space' ? { space: sp.spaceKey } : {}),
      },
      key,
      hit.scope === 'space' ? own : machine,
    ),
    caps: capsTextOf(f.settings, f.spaces, f.host),
  }
}

/** the rule-based warnings: each is a fact about the settings or a provider now, with its fix in words, and a button into
 *  the cell that changes it where a setting does. Risks first. Local models and what the operator chose with no risk
 *  (the same model on both, a backup that is the primary's model on a local server) are not warned about. */
function warningsOf(f: SummaryInput, conf: ConfRec[], rows: SummaryProvider[]): SummaryWarning[] {
  const out: SummaryWarning[] = []
  const byName = new Map(rows.map((r) => [r.provider, r]))
  const outOf = (provider: string) => byName.get(provider)?.runOuts.out ?? false
  const label = (provider: string) => byName.get(provider)?.name ?? provider
  const rowIdOf = (spaceKey: string) => (f.rows.includes(placeId.space(spaceKey, f.host)) ? placeId.space(spaceKey, f.host) : placeId.machine(f.host))
  const runsWords = (provider: string) => {
    const last = byName.get(provider)?.runOuts.last
    return last ? `${label(provider)}: ${last.reason.charAt(0).toLowerCase()}${last.reason.slice(1)}` : `${label(provider)}: its return is not seen yet`
  }
  const places = [...new Map(conf.map((c) => [c.spaceKey, c])).values()]
  for (const sp of places) {
    const here = conf.filter((c) => c.spaceKey === sp.spaceKey)
    const roles = (['task', 'coordinator', 'reviewer', 'advisor'] as MatrixRole[]).filter((r) => here.some((c) => c.role === r))
    for (const role of roles) {
      const slots = here.filter((c) => c.role === role).sort((a, b) => a.n - b.n)
      const primary = slots.find((c) => c.n === 0)
      const slotId = (n: number) => `${role}.${n}`
      // a role every model of which is blocked (0 allowed) in this space: nothing of it can start, whatever is free
      const blocks = slots.map((c) => blockingEntry(f, sp.spaceKey, c.key))
      const first = slots[0]
      if (first && blocks.every(Boolean)) {
        // one 0 holds every one of its models: it is lifted here, at the level it is set at (the same write the cap cell makes)
        const one = blocks.every((b) => b?.pattern === blocks[0]?.pattern)
        const unblock = one ? warningUnblock(f, sp, first.key) : undefined
        out.push({
          id: `blocked:${sp.spaceKey}:${role}`,
          level: 'risk',
          words: `${TITLE[role]} in ${sp.space} can never start: every model is blocked.`,
          fix: `Its models are at 0 allowed: change the blocked one in its cap cell (0 allowed blocks it), or give ${TITLE[role]} a model no limit blocks.`,
          go: { row: 'cap', slot: blocks[0]?.pattern ?? first.key },
          ...(unblock ? { unblock } : {}),
        })
      }
      // a role every model of which is blocked (0 allowed), not on its CLI's available models list, or on a CLI that offers no model
      else if (slots.length && slots.every((c, i) => blocks[i] || excludedKey(c.key))) {
        const none = slots.some((c, i) => !blocks[i] && noModelsKey(c.key))
        // the words keep "blocked or not on the available models list" until a CLI that offers no model is among them
        const why = none ? [blocks.some(Boolean) ? 'blocked' : '', slots.some((c, i) => !blocks[i] && !noModelsKey(c.key)) ? UNAVAILABLE : '', NO_MODELS].filter(Boolean) : ['blocked', UNAVAILABLE]
        out.push({
          id: `blocked:${sp.spaceKey}:${role}`,
          level: 'risk',
          words: `${TITLE[role]} in ${sp.space} can never start: every model is ${why.length > 1 ? `${why.slice(0, -1).join(', ')} or ${why.at(-1)}` : why[0]}.`,
          fix: none
            ? 'Pick a CLI that offers a model for it, or make a model available in Models → Available models.'
            : `Pick a model that is available and not blocked for it, or make one available in Models → Available models.`,
          go: { row: rowIdOf(sp.spaceKey), slot: slotId(0) },
        })
      }
      // a role whose every slot sits on a provider that is out now: nothing of it runs but by hand
      else if (slots.length && slots.every((c) => outOf(providerOf(c.key)))) {
        out.push({
          id: `out:${sp.spaceKey}:${role}`,
          level: 'risk',
          words: `${TITLE[role]} in ${sp.space}: the primary and every backup are out now (${[...new Set(slots.map((c) => providerOf(c.key)))].map(runsWords).join('; ')}).`,
          fix: `Give ${TITLE[role]} a backup on another provider, or wait: the primary is tried again once it answers.`,
          go: { row: rowIdOf(sp.spaceKey), slot: slotId(1) },
        })
      }
      // a slot that names a model off the list: an agent never starts on it, the next one of its chain takes its place
      // (or on a CLI that offers no model, by its own default or any model of it)
      for (const c of slots.filter((x) => excludedKey(x.key))) {
        const slot = `${TITLE[role]} · ${c.n === 0 ? 'Primary' : `Backup ${c.n}`} in ${sp.space}`
        const none = noModelsKey(c.key)
        out.push({
          id: `unavailable:${sp.spaceKey}:${role}:${c.n}`,
          level: 'note',
          words: none
            ? `${slot} is on ${harnessName(harnessOf(providerOf(c.key)))}, which offers no model: no agent starts on it, and the next one in its chain takes its place.`
            : `${slot} names ${labelOf(c.key)}, which is not on the available models list: no agent starts on it, and the next one in its chain takes its place.`,
          fix: none
            ? 'Pick another CLI for it, or make a model of this one available in Models → Available models.'
            : 'Pick another model for it, or make this one available in Models → Available models.',
          go: { row: rowIdOf(sp.spaceKey), slot: slotId(c.n) },
        })
      }
      // a backup that is the primary's model on a cloud provider: it runs out with the primary
      if (primary) {
        for (const b of slots.filter((c) => c.n > 0 && c.key === primary.key && !isLocal(providerOf(c.key)))) {
          out.push({
            id: `same:${sp.spaceKey}:${role}:${b.n}`,
            level: 'note',
            words: `${TITLE[role]} · Backup ${b.n} in ${sp.space} is the same model as its primary (${labelOf(b.key)}): when the primary runs out, the backup runs out with it.`,
            fix: 'Pick another provider or another model for it.',
            go: { row: rowIdOf(sp.spaceKey), slot: slotId(b.n) },
          })
        }
      }
    }
    // every role that runs runs on one cloud provider, and no backup of any role is elsewhere
    const active = roles.filter((r) => here.some((c) => c.role === r && c.n === 0))
    const providersHere = [...new Set(here.map((c) => providerOf(c.key)))]
    if (active.length >= 2 && providersHere.length === 1 && !isLocal(providersHere[0]!)) {
      out.push({
        id: `single:${sp.spaceKey}`,
        level: 'note',
        words: `Every role in ${sp.space} runs on ${label(providersHere[0]!)}, and no backup is on another provider: one run-out of its allowance stops all of them.`,
        fix: `Give one role a backup on another provider (Tasks · Backup 1, say).`,
        go: { row: rowIdOf(sp.spaceKey), slot: 'task.1' },
      })
    }
  }
  // a provider or a model blocked (0 allowed) while agents still run on it: they keep running, and nothing new starts on it
  for (const r of rows) {
    // what runs on it now (the runs the cap counts, atOnce.now), and the words for it
    const running = (n: number) => `${n} ${n === 1 ? 'agent still runs' : 'agents still run'}`
    if (r.atOnce.own?.max === 0 && r.atOnce.now > 0)
      out.push({
        id: `blocked-running:${r.provider}`,
        level: 'note',
        words: `${providerWords(r.provider)} is blocked (0 allowed), and ${running(r.atOnce.now)} on it: they keep running; nothing new starts on it.`,
        go: { row: 'cap', slot: r.provider },
      })
    for (const m of r.models) {
      if (excludedKey(m.key) && m.now.agents > 0 && m.atOnce.own?.max !== 0)
        out.push({
          id: `unavailable-running:${m.key}`,
          level: 'note',
          words: noModelsKey(m.key)
            ? `${m.label} is on ${r.harnessName}, which offers no model, and ${running(m.now.agents)} on it: they keep running; nothing new starts on it.`
            : `${m.label} is not on the available models list, and ${running(m.now.agents)} on it: they keep running; nothing new starts on it.`,
        })
      if (m.atOnce.own?.max === 0 && m.atOnce.now > 0)
        out.push({
          id: `blocked-running:${m.key}`,
          level: 'note',
          words: `${m.label} is blocked (0 allowed), and ${running(m.atOnce.now)} on it: they keep running; nothing new starts on it.`,
          go: { row: 'cap', slot: m.key },
        })
    }
  }
  // a list of available models whose patterns keep none of the CLI's models: the CLI offers every one, as if it were `all`
  for (const kind of SCOPED_CLIS) {
    const v = scopeView(kind)
    if (!v?.unmatched) continue
    out.push({
      id: `scope:${kind}`,
      level: 'note',
      words: `${scopeKeyOf(kind)} (${v.patterns?.join(', ')}) matches none of ${harnessName(kind)}'s models, so every one is on offer.`,
      fix: 'Fix its patterns in Models → Available models, or set it to all.',
    })
  }
  for (const r of rows) {
    if (r.runOuts.count7d >= PATTERN && !r.local) {
      out.push({
        id: `runouts:${r.provider}`,
        level: 'note',
        words: `${providerWords(r.provider)} ran out ${r.runOuts.count7d} times in the last 7 days; the last was ${r.runOuts.last ? r.runOuts.last.reason.toLowerCase() : 'not recorded'}.`,
        fix: 'Spread the work over other providers with backups, or check the plan it runs on.',
      })
    }
  }
  // a local model several working agents share: with no cap on it (models.maxAtOnce, its own or its provider's) a note asks
  // for one; at its cap, the tasks it holds say so
  for (const r of rows) {
    if (!r.local) continue
    if (r.atOnce.own && r.atOnce.held) {
      out.push({
        id: `held:${r.provider}`,
        level: 'note',
        words: `Held tasks wait for ${r.name.replace(' (local)', '')}: its cap of ${r.atOnce.own.max} at once is full (${r.atOnce.now} running).`,
        go: { row: 'cap', slot: r.provider },
      })
    }
    for (const m of r.models) {
      const cap = m.atOnce.own ?? m.atOnce.via
      if (!cap) {
        if (m.now.working < 2) continue
        out.push({
          id: `shared:${m.key}`,
          level: 'note',
          words: `${m.now.working} agents on ${r.name.replace(' (local)', '')} now (${m.label}), and no cap holds them: set a cap for it.`,
          fix: 'A cap says how many run at once; the others wait for a free slot.',
          go: { row: 'cap', slot: m.key },
        })
        continue
      }
      if (m.atOnce.own && m.atOnce.held) {
        out.push({
          id: `held:${m.key}`,
          level: 'note',
          words: `Held tasks wait for ${m.label}: ${cap.pattern} takes ${cap.max} at once and ${m.atOnce.now} run there now.`,
          go: { row: 'cap', slot: m.key },
        })
      }
    }
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'risk' ? -1 : 1))
}

/** the entry that blocks a model key for a space (0 allowed): the machine's, else the space's own sub-limit (the one the
 *  engine's choice reads too, choose.ts); none when nothing blocks it */
export function blockingEntry(f: SummaryInput, spaceKey: string, key: string): MaxEntry | undefined {
  // the engine's own rule (choose.ts, blockIn): a model's own entry holds over a broader 0 at the same level, so one already
  // unblocked that way is not blocked here either — a mark, a warning and a start never disagree
  return blockIn(capsOf(f.settings).entries, f.settings.maxAtOnce(spaceKey), key)?.entry
}

/** what is left of a window in words: its share used against 100 (an estimate past its learned limit is over it) */
export const leftWords = (share: number) => (share > 100 ? 'over its limit' : share === 100 ? 'at its limit' : `${Math.round(100 - share)}% left`)

/** the windows that are at or over the warning share and not refilled by `now`: a window that refilled says nothing of now,
 *  and one that has not started yet (no refill moment) says it has nothing used */
export function overWindows(q: QuotaFigure, at: number, now: number): { w: QuotaWindow; share: number }[] {
  return q.windows.flatMap((w) => {
    const share = shareOf(w)
    return share !== undefined && share >= at && windowLive(w, now) ? [{ w, share }] : []
  })
}

/** the rows grouped by the figure they carry: OpenCode Go's estimate is one object on both of its rows, so it is one group */
export function sharedQuotaRows(rows: SummaryProvider[]): { figure: QuotaFigure; rows: SummaryProvider[] }[] {
  const groups = new Map<QuotaFigure, SummaryProvider[]>()
  for (const r of rows) if (!r.local && r.quota) groups.set(r.quota, [...(groups.get(r.quota) ?? []), r])
  return [...groups].map(([figure, list]) => ({ figure, rows: list }))
}

/** the quota switch's warning: a role of a space whose every entry is at its quota switch point (quota.switchAt at that space),
 *  so a new start has nowhere else to go. Where "If no entry can start" waits, the starts are held until a refill (a risk); where it
 *  uses the first anyway, they go on (a note). A chain with an entry that has room, or a provider with no usable reading,
 *  says nothing */
function quotaChainWarningsOf(f: SummaryInput, conf: ConfRec[]): SummaryWarning[] {
  const hold = f.quotaHold
  if (!hold) return []
  const groups = new Map<string, ConfRec[]>()
  for (const c of conf) groups.set(`${c.spaceKey}|${c.role}`, [...(groups.get(`${c.spaceKey}|${c.role}`) ?? []), c])
  const out: SummaryWarning[] = []
  for (const [id, list] of groups) {
    const holds = list.flatMap((c) => {
      const h = hold(c.key, c.spaceKey)
      return h ? [h] : []
    })
    const first = list[0]
    // one entry with room, or a provider with no usable reading, and the chain has somewhere to go
    if (!first || holds.length < list.length) continue
    const wait = f.quotaLast?.(first.spaceKey) === 'wait'
    const parts = [...new Map(holds.map((h) => [h.provider, h])).values()].map(
      (h) => `${providerWords(h.provider)} ${h.estimate ? 'estimate ' : ''}${Math.round(h.share)}% (${h.window} window, switch at ${Math.round(h.at)}%${h.until ? `, until ${h.until}` : ''})`,
    )
    out.push({
      id: `quotachain:${id}`,
      level: wait ? 'risk' : 'note',
      words: `${TITLE[first.role]} in ${first.space}: every entry of its chain is at its quota switch point: ${andWords(parts)}.`,
      fix: wait
        ? 'New starts wait for a refill. Add a backup on another provider, raise the switch point, or set "If no entry can start" to use it anyway.'
        : 'New starts use the first entry anyway. Add a backup on another provider, or raise the switch point.',
      go: { row: f.rows.includes(placeId.space(first.spaceKey, f.host)) ? placeId.space(first.spaceKey, f.host) : placeId.machine(f.host), slot: `${first.role}.0` },
    })
  }
  return out
}

/** a list in words: "a", "a and b", "a, b and c" */
export const andWords = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list.join(''))

/** the quota warnings: a provider's window at or over quota.alertAt, what is left and when it refills, and the cells that
 *  use it most (the configured slots of its providers, by role and space). One warning per figure: a plan shared by
 *  two harnesses names both. Local servers have no quota: not warned about */
function quotaWarningsOf(f: SummaryInput, conf: ConfRec[], rows: SummaryProvider[]): SummaryWarning[] {
  const at = f.quota?.alertAt
  if (at === undefined) return []
  const rowIdOf = (spaceKey: string) => (f.rows.includes(placeId.space(spaceKey, f.host)) ? placeId.space(spaceKey, f.host) : placeId.machine(f.host))
  const out: SummaryWarning[] = []
  for (const { figure, rows: group } of sharedQuotaRows(rows)) {
    const over = overWindows(figure, at, f.now)
    if (!over.length) continue
    // the rows in the screens' harness order, so the words name them the same way whatever the usage order is
    const ordered = harnessGroups(group).flatMap((g) => g.list)
    const providers = ordered.map((r) => r.provider)
    const name = ordered.length > 1 ? `${ordered[0]!.name} (${andWords(ordered.map((r) => r.harnessName))})` : ordered[0]!.name
    const words = over
      .map(({ w, share }) => {
        const moment = refillMoment(w.resetAt)
        return `${w.name} is at ${Math.round(share)}%: ${leftWords(share)}${moment !== undefined ? `, refills ${clock(moment)}` : ''}`
      })
      .join('; ')
    // the cells that use it most: the configured slots of these providers, counted by role and space, the top two
    const cells = new Map<string, { role: MatrixRole; spaceKey: string; space: string; n: number }>()
    for (const c of conf.filter((x) => providers.includes(providerOf(x.key)))) {
      const k = `${c.spaceKey}|${c.role}`
      const cell = cells.get(k) ?? { role: c.role, spaceKey: c.spaceKey, space: c.space, n: 0 }
      cell.n++
      cells.set(k, cell)
    }
    const top = [...cells.values()].sort((a, b) => b.n - a.n || a.space.localeCompare(b.space)).slice(0, 2)
    const using = top.map((c) => `${TITLE[c.role]} in ${c.space} (${c.n} ${c.n === 1 ? 'slot' : 'slots'})`).join(' and ')
    const warning: SummaryWarning = {
      id: `quota:${[...providers].sort().join('+')}`,
      level: over.some((x) => x.share >= 100) ? 'risk' : 'note',
      words: `${name}: ${words}.`,
      fix: top.length
        ? `Most of its slots are ${using}. Give one of them a backup on another provider, or let the window refill before the work does.`
        : 'Give its roles a backup on another provider, or let the window refill before the work does.',
      ...(top[0] ? { go: { row: rowIdOf(top[0].spaceKey), slot: `${top[0].role}.0` } } : {}),
    }
    out.push(warning)
  }
  return out
}
