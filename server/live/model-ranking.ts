// Settings → Models → Ranking: the models that ran finished tasks, weighed the way the human's preset says. Everything here
// is a read of numbers something else recorded (eval-ledger.ts's records, the usage ledger's run-outs, the gates' counts):
// nothing is stored and nothing is invented. A number that no record can say is null, and the score is the weighted mean of
// the sub-scores a row does have, renormalized so missing data is neutral rather than zero. The external benchmark, when the
// human keeps one, is only shown beside the recorded numbers: it never changes a score.
import { readFileSync } from 'node:fs'
import { blockIn, type MaxEntry } from '../../shared/model-caps.ts'
import { RAISED_LEVELS } from '../../shared/priority.ts'
import { LEVEL_ROLES } from '../../shared/priority-keys.ts'
import { columnHelp, RANKING_COLUMNS } from '../../shared/ranking-help.ts'
import {
  GATE_PART,
  GATE_REVIEW,
  MERGE_REVIEW,
  PREFLIGHT_PART,
  RATINGS_DOWN_WATCH,
  ROUNDS_REVIEW,
  ROUNDS_WATCH,
  RUNOUTS_WATCH,
  SCORE_KEEP,
  SCORE_REVIEW,
  STALL_WATCH,
  TAKEOVER_REVIEW,
  TAKEOVER_WATCH,
  UNREVIEWED_COST,
} from '../../shared/ranking-marks.ts'
import type {
  ModelRanking,
  RankingPreset,
  RankingQuery,
  RankingRecentTask,
  RankingRole,
  RankingRow,
  RankingSignal,
  RankingSpaceBreakdown,
  RankingSubScores,
  RankingWeights,
} from '../../shared/types.ts'
import type { EvalTaskRecord } from './eval-ledger.ts'
import { capsOf, configuredOf, harnessName, isLocal, keyOf, labelOf, providerName } from './models-summary.ts'
import { placeId } from './places.ts'
import { kindOf, type Level, rolePairs, type Settings } from './settings.ts'
import { harnessOf, providerOf, type RunOut } from './usage-ledger.ts'

/** the named ways of weighing the five sub-scores, custom aside (the human's own preset is kept in model-eval.json) */
export const RANKING_PRESETS: Record<Exclude<RankingPreset, 'custom'>, RankingWeights> = {
  balanced: { delivery: 25, quality: 30, gate: 20, stability: 15, efficiency: 10 },
  quality: { delivery: 20, quality: 45, gate: 25, stability: 10, efficiency: 0 },
  reliability: { delivery: 25, quality: 15, gate: 15, stability: 40, efficiency: 5 },
  efficiency: { delivery: 20, quality: 20, gate: 10, stability: 10, efficiency: 40 },
}

/** the five parts of a score, in the order the weights are spelled */
const WEIGHT_KEYS: (keyof RankingWeights)[] = ['delivery', 'quality', 'gate', 'stability', 'efficiency']

/** one external benchmark's number for a model, and what its verdict says when it has one */
export interface ExternalBenchEntry {
  score: number
  verdict?: string
}

/** what a ranking reads: the finished tasks, the human's own preset, the run-outs, the settings and spaces it is weighed
 *  against, and an external benchmark when one was read */
export interface RankingInput {
  now: number
  query?: RankingQuery
  tasks: EvalTaskRecord[]
  customWeights: RankingWeights
  runOuts: RunOut[]
  settings: Settings
  /** this machine's host: the row ids a click on a row edits are built from it */
  host: string
  spaces: { key: string; name: string }[]
  externalBench?: Map<string, ExternalBenchEntry>
}

/** the input with the two reads every row needs, done once for the whole ranking */
type DraftInput = RankingInput & { conf: ReturnType<typeof configuredOf>; levels: LevelRec[]; caps: MaxEntry[]; since: number | null }

/** one model's numbers under one key, before it is ranked */
interface Draft {
  row: RankingRow
  /** the tasks the row's own numbers were counted on (the clean ones, when cleanOnly) */
  list: EvalTaskRecord[]
}

const clamp0_100 = (n: number) => Math.max(0, Math.min(100, n))
const round1 = (n: number) => Math.round(n * 10) / 10

/** the mean of a list, or null when it holds nothing */
const mean = (values: number[]): number | null => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null)

/** the median of a list, or null when it holds nothing: the middle value, the mean of the two in an even list */
const median = (values: number[]): number | null => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  const high = sorted[mid] ?? 0
  return sorted.length % 2 ? high : ((sorted[mid - 1] ?? 0) + high) / 2
}

/** a share in words, rounded to the percent: 0.75 is "75%" */
const pct = (share: number) => `${Math.round(share * 100)}%`

/** a group's model key: its own, or the part before the effort when a row is one model and effort */
const modelOfGroup = (groupKey: string, byEffort: boolean) => (byEffort ? groupKey.slice(0, groupKey.indexOf('|')) : groupKey)
/** that row's effort, when it is one model and effort */
const effortOfGroup = (groupKey: string, byEffort: boolean) => (byEffort ? groupKey.slice(groupKey.indexOf('|') + 1) || undefined : undefined)

/** 0 for the worst value of a metric and 1 for the best (1 when every row is the same): lower is better in efficiency */
const normalized = (value: number, min: number, max: number) => (max > min ? (max - value) / (max - min) : 1)

/** the weights a query weighs with: its preset's, overridden part by part by the screen's own sliders */
function resolveWeights(preset: RankingPreset, custom: RankingWeights, overrides?: Partial<RankingWeights>): RankingWeights {
  const base = preset === 'custom' ? custom : (RANKING_PRESETS[preset as Exclude<RankingPreset, 'custom'>] ?? RANKING_PRESETS.balanced)
  const out: RankingWeights = { ...base }
  for (const k of WEIGHT_KEYS) {
    const v = overrides?.[k]
    if (v !== undefined && Number.isFinite(v) && v >= 0) out[k] = v
  }
  return out
}

/** the composite score: the weighted mean of the sub-scores a row has, so a part nothing measured is neutral; null when
 *  every part is unknown, and when the weights leave out every part the row does have */
function scoreOf(sub: RankingSubScores, weights: RankingWeights): number | null {
  let sum = 0
  let weighed = 0
  for (const k of WEIGHT_KEYS) {
    const v = sub[k]
    if (v === null || weights[k] <= 0) continue
    sum += v * weights[k]
    weighed += weights[k]
  }
  return weighed > 0 ? round1(sum / weighed) : null
}

/** what a row suggests, and the numbers a decision would rest on, in words */
function signalOf(
  r: Pick<RankingRow, 'score' | 'tasks' | 'mergeRate' | 'avgRounds' | 'gatePassRate' | 'takeoverRate' | 'stallRate' | 'runOutsPer10' | 'ratingsUp' | 'ratingsDown'>,
  minSample: number,
): { signal: RankingSignal; reasons: string[] } {
  if (r.tasks < minSample) return { signal: 'low-sample', reasons: [`Low sample (${r.tasks} of ${minSample} min)`] }
  const review: string[] = []
  if (r.score !== null && r.score < SCORE_REVIEW) review.push(`score ${r.score} of 100`)
  if (r.takeoverRate !== null && r.takeoverRate >= TAKEOVER_REVIEW) review.push(`taken over on ${pct(r.takeoverRate)} of its tasks`)
  if (r.mergeRate !== null && r.mergeRate < MERGE_REVIEW) review.push(`delivered ${pct(r.mergeRate)} of its tasks`)
  if (r.avgRounds !== null && r.avgRounds >= ROUNDS_REVIEW) review.push(`${round1(r.avgRounds)} review rounds a task`)
  if (r.gatePassRate !== null && r.gatePassRate < GATE_REVIEW) review.push(`the gate refused ${pct(1 - r.gatePassRate)} of its runs`)
  if (review.length) return { signal: 'review', reasons: review }
  const watch: string[] = []
  if (r.score !== null && r.score < SCORE_KEEP) watch.push(`score ${r.score} of 100`)
  if (r.stallRate !== null && r.stallRate >= STALL_WATCH) watch.push(`stalled on ${pct(r.stallRate)} of its tasks`)
  if (r.takeoverRate !== null && r.takeoverRate >= TAKEOVER_WATCH) watch.push(`taken over on ${pct(r.takeoverRate)} of its tasks`)
  if (r.avgRounds !== null && r.avgRounds >= ROUNDS_WATCH) watch.push(`${round1(r.avgRounds)} review rounds a task`)
  if (r.runOutsPer10 !== null && r.runOutsPer10 >= RUNOUTS_WATCH) watch.push(`${round1(r.runOutsPer10)} run-outs per 10 tasks`)
  if (r.ratingsDown > r.ratingsUp && r.ratingsDown >= RATINGS_DOWN_WATCH) watch.push(`${r.ratingsDown} of the human's ratings down`)
  if (watch.length) return { signal: 'watch', reasons: watch }
  return { signal: 'keep', reasons: ['Consistent across delivery, review and stability'] }
}

/** one CSV line's cells, its quotes taken off and a doubled quote inside one read as one */
function cells(line: string, sep: string): string[] {
  const out: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line.charAt(i)
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (line[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (ch === '"') quoted = true
    else if (ch === sep) {
      out.push(cell)
      cell = ''
    } else cell += ch
  }
  out.push(cell)
  return out
}

/** a benchmark's number as written: 92.932, "92,932" (a decimal comma) and "1,234.5" (a thousands comma) all read */
function benchNumber(text: string | undefined): number | undefined {
  const raw = (text ?? '').trim().replace(/\s/g, '').replace(/%$/, '')
  if (!raw) return undefined
  const plain = raw.includes('.') && raw.includes(',') ? raw.replace(/,/g, '') : raw.replace(',', '.')
  const n = Number.parseFloat(plain)
  return Number.isFinite(n) ? n : undefined
}

/** the keys a model is looked up under: its own, and the same model without its harness (pi.opencode-go/x → opencode-go/x,
 *  and its model id), so a benchmark written in any of them finds it */
function benchKeys(model: string): string[] {
  const m = model.trim().toLowerCase()
  const out = new Set([m])
  const slash = m.indexOf('/')
  if (slash > 0) {
    const provider = m.slice(0, slash)
    const rest = m.slice(slash + 1)
    const dot = provider.indexOf('.')
    if (dot > 0) out.add(`${provider.slice(dot + 1)}/${rest}`)
    out.add(rest)
  }
  return [...out]
}

/**
 * An external benchmark kept by the human (`<home>/benchmark-ranking.csv`): a semicolon- or comma-separated file with a
 * `model` column and an `index` one, and a `verdict` when it has one. A missing or unreadable file is no benchmark: the
 * ranking holds no number it did not read.
 */
export function readExternalBenchmark(file: string): Map<string, ExternalBenchEntry> {
  const out = new Map<string, ExternalBenchEntry>()
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return out
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return out
  const first = lines[0] ?? ''
  const sep = first.includes(';') ? ';' : ','
  const header = cells(first, sep).map((c) => c.trim().toLowerCase())
  const modelAt = header.indexOf('model')
  const scoreAt = header.indexOf('index')
  if (modelAt < 0 || scoreAt < 0) return out
  const verdictAt = header.indexOf('verdict')
  for (const line of lines.slice(1)) {
    const parts = cells(line, sep)
    const model = parts[modelAt]?.trim()
    const score = benchNumber(parts[scoreAt])
    if (!model || score === undefined) continue
    const verdict = verdictAt >= 0 ? parts[verdictAt]?.trim() : undefined
    const entry: ExternalBenchEntry = { score, ...(verdict ? { verdict } : {}) }
    for (const key of benchKeys(model)) if (!out.has(key)) out.set(key, entry)
  }
  return out
}

/** the benchmark's number for a model key, by any of the keys it is kept under */
function benchOf(bench: Map<string, ExternalBenchEntry> | undefined, key: string): ExternalBenchEntry | undefined {
  if (!bench) return undefined
  for (const k of benchKeys(key)) {
    const entry = bench.get(k)
    if (entry) return entry
  }
  return undefined
}

/** where Settings put a model for a role, and the slot a click on its row edits: the primary's space row when it has one,
 *  else a backup's, else none */
function settingsFor(
  conf: ReturnType<typeof configuredOf>,
  key: string,
  role: 'task' | 'reviewer',
  host: string,
  levels: LevelRec[] = [],
): { configured: RankingRow['configured']; editTarget?: { row: string; slot: string } } {
  // the primary's slot first, then a backup's, and a space's own row before the home space's machine row
  const mine = conf.filter((c) => c.role === role && c.key === key).sort((a, b) => a.n - b.n || Number(a.spaceKey === '~') - Number(b.spaceKey === '~') || a.spaceKey.localeCompare(b.spaceKey))
  const first = mine[0]
  // a place in a priority level's chain (task.high, reviewer.critical) counts as configured too, though no slot of the
  // matrix's own rows edits it: the role's own chain decides the state when it holds the model, the level chain otherwise
  const lv = first ? undefined : levels.filter((c) => c.role === role && c.key === key).sort((a, b) => a.n - b.n)[0]
  const configured = first ? (first.n === 0 ? 'primary' : 'backup') : lv ? (lv.n === 0 ? 'primary' : 'backup') : 'inactive'
  if (!first) return { configured }
  const row = first.spaceKey === '~' ? placeId.machine(host) : placeId.space(first.spaceKey, host)
  return { configured, editTarget: { row, slot: `${role}:${first.n}` } }
}

/** a place in a priority level's chain, as the settings read it at one space */
export interface LevelRec {
  key: string
  role: 'task' | 'reviewer'
  level: string
  n: number
  spaceKey: string
}

/** every place of every priority level's chain (task.high, task.critical, reviewer.high, reviewer.critical) at each space of
 *  this machine: a level that sets no chain of its own ("Same as Normal") holds none */
export function levelConfiguredOf(s: Settings, spaces: { key: string; name: string }[]): LevelRec[] {
  const places = spaces.length ? spaces : [{ key: '~', name: 'home' }]
  const out: LevelRec[] = []
  for (const sp of places) {
    const at: Level = { space: sp.key }
    for (const role of LEVEL_ROLES) {
      for (const level of RAISED_LEVELS) {
        rolePairs(`${role}.${level}`).forEach((pair, n) => {
          const kind = kindOf(s.readAt(pair.cli, at).value)
          if (!kind) return
          out.push({ key: keyOf(kind, s.modelOf(pair.name, kind, sp.key).model), role, level, n, spaceKey: sp.key })
        })
      }
    }
  }
  return out
}

/** how long a row's tasks were at work: the active time when any task has it, else the wall time, else nothing */
function timeOf(list: EvalTaskRecord[]): { medianActiveMs: number | null; timeSource: RankingRow['timeSource'] } {
  const active = list.flatMap((t) => (t.activeMs !== undefined && t.activeMs > 0 ? [t.activeMs] : []))
  if (active.length) return { medianActiveMs: median(active), timeSource: 'active' }
  const wall = list.flatMap((t) => (t.wallMs !== undefined ? [t.wallMs] : []))
  if (wall.length) return { medianActiveMs: median(wall), timeSource: 'wall' }
  return { medianActiveMs: null, timeSource: 'none' }
}

/** a row's task counts, delivery and the gate runs of its work */
function deliveryOf(list: EvalTaskRecord[]) {
  const tasks = list.length
  const merged = list.filter((t) => t.outcome === 'merged').length
  const closed = tasks - merged
  const unreviewed = list.filter((t) => t.unreviewed).length
  const gatePassed = list.reduce((n, t) => n + t.gatePassed, 0)
  const gateRefused = list.reduce((n, t) => n + t.gateRefused, 0)
  const preflightPassed = list.reduce((n, t) => n + t.preflightPassed, 0)
  const preflightRefused = list.reduce((n, t) => n + t.preflightRefused, 0)
  return {
    tasks,
    merged,
    closed,
    unreviewed,
    mergeRate: tasks ? merged / tasks : null,
    gatePassed,
    gateRefused,
    gatePassRate: gatePassed + gateRefused ? gatePassed / (gatePassed + gateRefused) : null,
    preflightPassed,
    preflightRefused,
    preflightPassRate: preflightPassed + preflightRefused ? preflightPassed / (preflightPassed + preflightRefused) : null,
  }
}

/** a row's review numbers: the tasks that had rounds, how many they needed, and how many were enough */
function reviewOf(list: EvalTaskRecord[]) {
  const reviewed = list.filter((t) => t.reviews > 0)
  const rounds = reviewed.map((t) => t.reviews)
  const roundDist: [number, number, number, number] = [0, 0, 0, 0]
  for (const r of rounds) {
    const at = Math.min(3, r - 1)
    roundDist[at] = (roundDist[at] ?? 0) + 1
  }
  return {
    reviewedTasks: reviewed.length,
    avgRounds: mean(rounds),
    firstPassRate: reviewed.length ? reviewed.filter((t) => t.reviews === 1 && t.outcome === 'merged').length / reviewed.length : null,
    extraRoundsRate: reviewed.length ? reviewed.filter((t) => t.reviewsAdded > 0).length / reviewed.length : null,
    roundDist,
  }
}

/** the human's ratings of a row's tasks */
function ratingsOf(list: EvalTaskRecord[]) {
  let ratingsUp = 0
  let ratingsDown = 0
  const ratingTags: Record<string, number> = {}
  for (const t of list) {
    if (!t.rating) continue
    if (t.rating.vote === 'up') ratingsUp++
    else ratingsDown++
    for (const tag of t.rating.tags ?? []) ratingTags[tag] = (ratingTags[tag] ?? 0) + 1
  }
  return { ratingsUp, ratingsDown, ratingTags }
}

/** one row's space breakdown: where its numbers came from */
function spacesOf(list: EvalTaskRecord[], names: Map<string, string>): RankingSpaceBreakdown[] {
  const groups = new Map<string, EvalTaskRecord[]>()
  for (const t of list) {
    const g = groups.get(t.space)
    if (g) g.push(t)
    else groups.set(t.space, [t])
  }
  return [...groups.entries()]
    .map(([space, tasks]) => {
      const d = deliveryOf(tasks)
      const r = reviewOf(tasks)
      return {
        space,
        spaceName: names.get(space) ?? space,
        tasks: d.tasks,
        merged: d.merged,
        avgRounds: r.avgRounds,
        firstPassRate: r.firstPassRate,
        gatePassRate: d.gatePassRate,
        medianActiveMs: timeOf(tasks).medianActiveMs,
      }
    })
    .sort((a, b) => b.tasks - a.tasks || a.space.localeCompare(b.space))
}

/** one row's newest finished tasks, the evidence behind its signal */
function recentOf(list: EvalTaskRecord[], names: Map<string, string>): RankingRecentTask[] {
  return [...list]
    .sort((a, b) => b.doneAt - a.doneAt)
    .slice(0, 12)
    .map((t) => ({
      id: t.id,
      title: t.title,
      space: t.space,
      spaceName: names.get(t.space) ?? t.space,
      outcome: t.outcome,
      at: t.doneAt,
      rounds: t.reviews,
      activeMs: t.activeMs ?? t.wallMs ?? null,
      switched: t.switched,
      ...(t.rating ? { rating: t.rating } : {}),
    }))
}

/** the row the ranking shows first: the score, the rank, and what it suggests */
function finishRow(row: RankingRow, weights: RankingWeights, minSample: number) {
  row.score = scoreOf(row.subScores, weights)
  const { signal, reasons } = signalOf(row, minSample)
  row.signal = signal
  row.reasons = reasons
}

/** a row's identity, as every screen names a model */
function identity(key: string, effort: string | undefined): Pick<RankingRow, 'key' | 'provider' | 'providerName' | 'harness' | 'harnessName' | 'label' | 'local' | 'effort'> {
  const provider = providerOf(key)
  const harness = harnessOf(provider)
  const label = labelOf(key)
  return {
    key,
    provider,
    providerName: providerName(provider),
    harness,
    harnessName: harnessName(harness),
    label: effort ? `${label} (${effort})` : label,
    local: isLocal(provider),
    ...(effort ? { effort } : {}),
  }
}

/** a model's live numbers as a row reads them: nothing is 0 for a number no record has */
function usageOf(list: EvalTaskRecord[]) {
  const called = list.filter((t) => t.calls !== undefined && t.calls > 0)
  const costs = list.flatMap((t) => (t.cost !== undefined ? [t.cost] : []))
  return { medianTokens: median(called.map((t) => t.tokens ?? 0)), medianCalls: median(called.map((t) => t.calls ?? 0)), medianCost: median(costs) }
}

/** the tasks that ran in the window, split by the role the ranking is about */
function taskRows(input: DraftInput, base: EvalTaskRecord[], cleanOnly: boolean, byEffort: boolean, minSample: number, weights: RankingWeights, names: Map<string, string>): Draft[] {
  const { conf, runOuts, externalBench, since } = input
  // a takeover is counted over every task of the window, before cleanOnly drops the mixed ones from the numbers: a model
  // that constantly falls off and gets rescued keeps its count, which is exactly what the ranking is for
  const takeoverBy = new Map<string, number>()
  for (const t of base) {
    if (!t.switched) continue
    const blamed = t.tookOverFrom ?? t.primaryKey
    const key = byEffort ? `${blamed}|${t.primaryEffort ?? ''}` : blamed
    takeoverBy.set(key, (takeoverBy.get(key) ?? 0) + 1)
  }
  const counted = cleanOnly ? base.filter((t) => !t.switched) : base
  const groups = new Map<string, EvalTaskRecord[]>()
  const groupOf = (t: EvalTaskRecord) => (byEffort ? `${t.primaryKey}|${t.primaryEffort ?? ''}` : t.primaryKey)
  for (const t of counted) {
    const key = groupOf(t)
    const g = groups.get(key)
    if (g) g.push(t)
    else groups.set(key, [t])
  }
  // a model whose every task was rescued has no clean task left: its row stays, with its takeovers and no other number,
  // so the model that kept falling off is still the one the ranking shows
  for (const key of takeoverBy.keys()) if (!groups.has(key)) groups.set(key, [])
  const drafts: Draft[] = []
  for (const [groupKey, list] of groups) {
    const key = modelOfGroup(groupKey, byEffort)
    const effort = effortOfGroup(groupKey, byEffort)
    const d = deliveryOf(list)
    const r = reviewOf(list)
    const ratings = ratingsOf(list)
    const time = timeOf(list)
    const usage = usageOf(list)
    const stalls = list.filter((t) => t.stalled).length
    const troubles = list.filter((t) => t.trouble).length
    const takeovers = takeoverBy.get(groupKey) ?? 0
    // a takeover task the clean list left out still belongs in the rate's denominator
    const already = list.filter((t) => t.switched).length
    const extra = Math.max(0, takeovers - already)
    const runOutsMine = runOuts.filter((o) => o.role === 'task' && o.key === key && (since === null || o.at >= since))
    const advisorCalls = list.reduce((n, t) => n + t.advisorCalls, 0)
    const humans = list.map((t) => t.humanTurns)
    const bench = benchOf(externalBench, key)
    const where = settingsFor(conf, key, 'task', input.host, input.levels)
    const row: RankingRow = {
      rank: null,
      ...identity(key, effort),
      configured: where.configured,
      blocked: !!blockIn(input.caps, [], key),
      score: null,
      subScores: { delivery: null, quality: null, gate: null, stability: null, efficiency: null },
      lowSample: false,
      tasks: d.tasks,
      merged: d.merged,
      closed: d.closed,
      unreviewed: d.unreviewed,
      mergeRate: d.mergeRate,
      ...r,
      gatePassed: d.gatePassed,
      gateRefused: d.gateRefused,
      gatePassRate: d.gatePassRate,
      preflightPassed: d.preflightPassed,
      preflightRefused: d.preflightRefused,
      preflightPassRate: d.preflightPassRate,
      stalls,
      stallRate: d.tasks ? stalls / d.tasks : null,
      takeovers,
      takeoverRate: d.tasks + extra ? Math.min(1, takeovers / (d.tasks + extra)) : null,
      troubles,
      runOuts: runOutsMine.length,
      runOutsPer10: d.tasks ? (runOutsMine.length / d.tasks) * 10 : null,
      advisorCalls,
      advisorRate: d.tasks ? advisorCalls / d.tasks : null,
      medianHumanTurns: median(humans),
      ...time,
      ...usage,
      ...ratings,
      ...(bench ? { externalScore: bench.score, ...(bench.verdict ? { externalVerdict: bench.verdict } : {}) } : {}),
      signal: 'keep',
      reasons: [],
      spaces: spacesOf(list, names),
      recent: recentOf(list, names),
      ...(where.editTarget && !byEffort ? { editTarget: where.editTarget } : {}),
    }
    // the transparent parts of the score, each null when nothing recorded can say it
    row.subScores.delivery = d.tasks ? round1(clamp0_100((d.mergeRate ?? 0) * 100 - (d.unreviewed / d.tasks) * 100 * UNREVIEWED_COST)) : null
    row.subScores.quality = qualityOf(r, ratings)
    const gateParts: [number | null, number][] = [
      [d.gatePassRate, GATE_PART],
      [d.preflightPassRate, PREFLIGHT_PART],
    ]
    const known = gateParts.filter((p): p is [number, number] => p[0] !== null)
    const gateWeight = known.reduce((n, [, w]) => n + w, 0)
    row.subScores.gate = gateWeight > 0 ? round1(clamp0_100((known.reduce((n, [v, w]) => n + v * w, 0) / gateWeight) * 100)) : null
    row.subScores.stability = round1(clamp0_100(100 - (row.stallRate ?? 0) * 35 - (row.takeoverRate ?? 0) * 60 - (d.tasks ? troubles / d.tasks : 0) * 40 - Math.min(row.runOutsPer10 ?? 0, 5) * 8))
    row.lowSample = d.tasks < minSample
    finishRow(row, weights, minSample)
    drafts.push({ row, list })
  }
  return drafts
}

/** the quality part, 0 to 100: the review rounds a model's work needed, and what the human said of it. The review part is
 *  in points out of 100: the first-pass share (0 to 1, the reviewed tasks merged after one round) is worth up to 50; the
 *  rounds score (0 to 100: 100 at one round on average, 0 at four or more, a line between) is worth half of itself, up to
 *  50, because it is already on a 0 to 100 scale and the shares are not; the extra-rounds share (0 to 1, the reviewed
 *  tasks a coordinator gave one more round) takes up to 30 off. With three or more ratings the review part is 80% of the
 *  quality and the share of up votes (0 to 100) is 20%; with ratings only, the quality is that share. */
function qualityOf(review: ReturnType<typeof reviewOf>, ratings: ReturnType<typeof ratingsOf>): number | null {
  const total = ratings.ratingsUp + ratings.ratingsDown
  if (review.reviewedTasks > 0 && review.avgRounds !== null) {
    const roundsScore = clamp0_100(((4 - review.avgRounds) / 3) * 100)
    const base = (review.firstPassRate ?? 0) * 50 + roundsScore * 0.5 - (review.extraRoundsRate ?? 0) * 30
    const blended = total >= 3 ? base * 0.8 + (ratings.ratingsUp / total) * 100 * 0.2 : base
    return round1(clamp0_100(blended))
  }
  if (total > 0) return round1((ratings.ratingsUp / total) * 100)
  return null
}

/** a row's reviewer numbers: every round its reviewer ran, and the ones given back because it reviewed nothing */
function reviewerDrafts(input: DraftInput, base: EvalTaskRecord[], cleanOnly: boolean, byEffort: boolean, minSample: number, weights: RankingWeights, names: Map<string, string>): Draft[] {
  const { conf, runOuts, externalBench, since } = input
  const runs = (cleanOnly ? base.filter((t) => !t.switched) : base).flatMap((t) => t.reviewerRuns.map((r) => ({ task: t, run: r })))
  const groups = new Map<string, { task: EvalTaskRecord; run: EvalTaskRecord['reviewerRuns'][number] }[]>()
  for (const x of runs) {
    const key = byEffort ? `${x.run.key}|${x.run.effort ?? ''}` : x.run.key
    const g = groups.get(key)
    if (g) g.push(x)
    else groups.set(key, [x])
  }
  const drafts: Draft[] = []
  for (const [groupKey, list] of groups) {
    const key = modelOfGroup(groupKey, byEffort)
    const effort = effortOfGroup(groupKey, byEffort)
    const reviewed = [...new Map(list.map((x) => [x.task.id, x.task])).values()]
    const lost = list.filter((x) => x.run.lost).length
    const ran = list.length
    const completed = ran - lost
    const roundsPerTask = new Map<string, number>()
    for (const x of list) roundsPerTask.set(x.task.id, (roundsPerTask.get(x.task.id) ?? 0) + 1)
    const runOutsMine = runOuts.filter((o) => o.role === 'reviewer' && o.key === key && (since === null || o.at >= since))
    const runOutsPer10 = reviewed.length ? (runOutsMine.length / reviewed.length) * 10 : null
    const valid = ran ? completed / ran : null
    const where = settingsFor(conf, key, 'reviewer', input.host, input.levels)
    const bench = benchOf(externalBench, key)
    const row: RankingRow = {
      rank: null,
      ...identity(key, effort),
      configured: where.configured,
      blocked: !!blockIn(input.caps, [], key),
      score: null,
      subScores: { delivery: valid === null ? null : round1(valid * 100), quality: null, gate: null, stability: null, efficiency: null },
      lowSample: reviewed.length > 0 && reviewed.length < minSample,
      tasks: reviewed.length,
      merged: completed,
      closed: lost,
      unreviewed: 0,
      mergeRate: valid,
      reviewedTasks: reviewed.length,
      avgRounds: mean([...roundsPerTask.values()]),
      firstPassRate: null,
      extraRoundsRate: null,
      roundDist: [0, 0, 0, 0],
      gatePassed: 0,
      gateRefused: 0,
      gatePassRate: null,
      preflightPassed: 0,
      preflightRefused: 0,
      preflightPassRate: null,
      stalls: 0,
      stallRate: null,
      takeovers: 0,
      takeoverRate: null,
      troubles: 0,
      runOuts: runOutsMine.length,
      runOutsPer10,
      advisorCalls: 0,
      advisorRate: null,
      medianHumanTurns: null,
      medianActiveMs: null,
      timeSource: 'none',
      medianTokens: null,
      medianCalls: null,
      medianCost: null,
      ratingsUp: 0,
      ratingsDown: 0,
      ratingTags: {},
      ...(bench ? { externalScore: bench.score, ...(bench.verdict ? { externalVerdict: bench.verdict } : {}) } : {}),
      signal: 'keep',
      reasons: [],
      spaces: spacesOf(reviewed, names),
      recent: recentOf(reviewed, names),
      ...(where.editTarget && !byEffort ? { editTarget: where.editTarget } : {}),
    }
    row.subScores.stability = round1(clamp0_100((valid ?? 0) * 100 - Math.min(runOutsPer10 ?? 0, 5) * 8))
    finishRow(row, weights, minSample)
    drafts.push({ row, list: reviewed })
  }
  return drafts
}

/** the rows with a rank first (score, then tasks, then key), the low samples after them by tasks and key */
function rankRows(drafts: Draft[]): RankingRow[] {
  const rows = drafts.map((d) => d.row)
  const ranked = rows.filter((r) => !r.lowSample).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.tasks - a.tasks || a.key.localeCompare(b.key))
  ranked.forEach((r, i) => {
    r.rank = i + 1
  })
  const low = rows.filter((r) => r.lowSample).sort((a, b) => b.tasks - a.tasks || a.key.localeCompare(b.key))
  for (const r of low) r.rank = null
  return [...ranked, ...low]
}

/** Settings → Models → Ranking: every model's row for a query, weighed the way its preset says */
export function computeModelRanking(input: RankingInput): ModelRanking {
  const q = input.query ?? {}
  const role: RankingRole = q.role === 'reviewer' ? 'reviewer' : 'task'
  const preset: RankingPreset = q.preset ?? 'balanced'
  const cleanOnly = q.cleanOnly ?? true
  const byEffort = q.byEffort ?? false
  const minSample = typeof q.minSample === 'number' && Number.isFinite(q.minSample) && q.minSample > 0 ? Math.floor(q.minSample) : 5
  const days = typeof q.days === 'number' && Number.isFinite(q.days) && q.days > 0 ? q.days : null
  const space = q.space?.trim() ? q.space.trim() : null
  const weights = resolveWeights(preset, input.customWeights, q.weights)
  const since = days === null ? null : input.now - days * 86_400_000
  const names = new Map(input.spaces.map((s) => [s.key, s.name]))
  const inWindow = input.tasks.filter((t) => since === null || t.doneAt >= since)
  const present = [...new Set(inWindow.map((t) => t.space))]
  const spaces = present.map((key) => ({ key, name: names.get(key) ?? key })).sort((a, b) => a.name.localeCompare(b.name))
  const base = space === null ? inWindow : inWindow.filter((t) => t.space === space)
  // configuredOf reads the settings at each space of this machine; it is one read for every row
  const withConf: DraftInput = { ...input, conf: configuredOf(input.settings, input.spaces), levels: levelConfiguredOf(input.settings, input.spaces), caps: capsOf(input.settings).entries, since }
  const drafts = role === 'reviewer' ? reviewerDrafts(withConf, base, cleanOnly, byEffort, minSample, weights, names) : taskRows(withConf, base, cleanOnly, byEffort, minSample, weights, names)
  // efficiency is relative to the other rows: only a row with time, tokens or human turns has it, and cost counts only for a
  // row that has one, so a CLI without a cost estimate is never marked down for it
  const times = drafts.flatMap((d) => (d.row.medianActiveMs !== null ? [d.row.medianActiveMs] : []))
  const tokens = drafts.flatMap((d) => (d.row.medianTokens !== null ? [d.row.medianTokens] : []))
  const turns = drafts.flatMap((d) => (d.row.medianHumanTurns !== null ? [d.row.medianHumanTurns] : []))
  const costs = drafts.flatMap((d) => (d.row.medianCost !== null ? [d.row.medianCost] : []))
  const span = (list: number[]) => ({ min: Math.min(...list), max: Math.max(...list) })
  const ts = span(times)
  const ks = span(tokens)
  const hs = span(turns)
  const cs = span(costs)
  for (const d of drafts) {
    const parts: number[] = []
    if (d.row.medianActiveMs !== null) parts.push(normalized(d.row.medianActiveMs, ts.min, ts.max))
    if (d.row.medianTokens !== null) parts.push(normalized(d.row.medianTokens, ks.min, ks.max))
    if (d.row.medianHumanTurns !== null) parts.push(normalized(d.row.medianHumanTurns, hs.min, hs.max))
    if (d.row.medianCost !== null) parts.push(normalized(d.row.medianCost, cs.min, cs.max))
    d.row.subScores.efficiency = parts.length ? round1((mean(parts) ?? 0) * 100) : null
    // the composite is weighed again now that efficiency is known
    finishRow(d.row, weights, minSample)
  }
  const rows = rankRows(drafts)
  // the words each column's help panel shows come with the rows: they need the window's preset, weights and sample
  const ctx = { preset, weights, role, minSample }
  return {
    at: input.now,
    query: { role, preset, cleanOnly, byEffort, minSample, days, space },
    weights,
    customWeights: { ...input.customWeights },
    spaces,
    totalTasks: base.length,
    rows,
    help: Object.fromEntries(RANKING_COLUMNS.map((col) => [col, columnHelp(col, ctx)])),
    hasExternalBench: rows.some((r) => r.externalScore !== undefined),
  }
}
