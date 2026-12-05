// The usage ledger: what each model of each provider used, by the hour, read from the logs of Shepherdr's own agents
// (usage-feed.ts), and each provider's run-outs (retry.ts runOutOf), kept in usage.json in Shepherdr's home. Nothing
// here reads a log or a provider: a count is what the logs said when they were read, and a provider's quota figure
// (quota: a read of its own, 4b) is set by whoever reads it. Settings → Models → Summary reads it (models-summary.ts).
//
// Shape: usage is provider/model → hour (ms ÷ 3,600,000) → { tokens, calls, cost? }; the hours go back KEEP_USAGE (35
// days). Alongside it, chats is chat → the same totals with the time of the chat's last call, one small record per chat
// (task, reviewer or coordinator) so a task's panel and the summary's per-space lines can say what that task or space
// used. It is pruned by the same 35-day pass and by the chats whose agent records are gone (usage-feed.ts); it adds a
// lookup to count() but no write of its own — save() is the one debounced writer.
// Windows are whole hours: the hour a window starts in counts whole, so "the last 5 h" is 5 to 6 hours.
// Dedupe: a call is counted once per chat, by the call's own id (readers/: Claude Code's message id, pi's message id,
// Codex's file and offset). A resumed session copies the calls before it into its new log file, so the ids repeat
// across a chat's files, and a per-file position alone would count them twice; a per-chat set of the ids inside the
// window does not, and a restart re-reads nothing it has counted. The ids go back as far as the usage does.

import type { QuotaFigure, UsageTotals } from '../../shared/types.ts'
import { dayName } from '../../shared/when.ts'
import { home, readJson, writeJson } from '../store.ts'
import { agyBaseId } from './models.ts'

export type { UsageTotals }

export const HOUR = 3_600_000
/** how far back usage and the ids that dedupe it are kept: a call older than this is not counted at all */
export const KEEP_USAGE = 35 * 24 * HOUR
/** how far back run-outs are kept */
export const KEEP_RUNOUTS = 60 * 24 * HOUR
/** A change is written this long after it was made, once (not on each call). Under a steady trickle of events (a usage
 *  row on every turn of many agents) the delay grows from MIN to MAX, so the whole 5.5 MB store is not rewritten every
 *  5 s; a quiet spell resets it to MIN so a one-off change is durable soon. Every reader — models.maxAtOnce, the plan
 *  limits, the screen and shepherdr status — reads this ledger's in-memory state; only the constructor reads
 *  usage.json, so a longer on-disk delay cannot pass a cap with stale data. stop()/flush() write the file now. */
export const SAVE_AFTER_MIN = 5_000
export const SAVE_AFTER_MAX = 30_000

/** the role of the chat a run-out cut off: a task's agent, a task's reviewer, a coordinator (a chat of a place) */
export type RunRole = 'task' | 'reviewer' | 'coordinator'

export interface Bucket {
  tokens: number
  calls: number
  /** pi's own cost estimate, in dollars, summed over the calls that had one */
  cost?: number
}

/** one provider's run-out: its allowance or credit used up in a chat's turn (retry.ts) */
export interface RunOut {
  /** when the cut-off turn's log says it happened */
  at: number
  /** the model key it ran on (provider/model) */
  key: string
  /** the chat (agent) it cut off */
  chat: string
  role: RunRole
  /** the reason in words, as retry.ts says it ("Out of allowance until 5pm", "Out of credit") */
  reason: string
  /** the provider's words, a few hundred characters */
  words: string
  /** when it resets, as the words show it (ISO times in local time), and when that is (ms), where retry.ts could work
   *  it out: an ISO time, a clock ("2:10am"), a date with its clock, or a wait from now */
  reset?: string
  resetAt?: number
}

/** one chat's totals since counting began for it: what its calls used, and when its last call was, for the prune */
export interface ChatTotals extends UsageTotals {
  at: number
}

/** usage.json's format: 2 is the harness keys (pi.spark/…, claude/…); a file with no version is 1 */
export const VERSION = 2
/** a quota or alert key from before the harness keys, and its name now */
const RENAMED_PROVIDERS: Record<string, string> = { anthropic: 'claude', commandcode: 'pi.commandcode', 'opencode-go': 'opencode.opencode-go' }

interface Stored {
  /** the format (VERSION); none for a file written before it existed */
  version?: number
  usage: Record<string, Record<string, Bucket>>
  /** per chat: its totals in the window, with the time of its last call */
  chats: Record<string, ChatTotals>
  /** per chat: each counted call id, with its hour */
  seen: Record<string, Record<string, number>>
  runOuts: RunOut[]
  quotas: Record<string, QuotaFigure>
  /** each quota window that alerted and has not been under its share since: the moment it alerted for (0: none) */
  alerts: Record<string, number>
  /** per log file: its inode and the offset of the first line not read (usage-feed.ts) */
  files: Record<string, { ino: number; offset: number }>
  /** when the first read of every log of Shepherdr's agents was done: the backfill, done once */
  backfilled?: number
}

const fresh = (): Stored => ({ version: VERSION, usage: {}, chats: {}, seen: {}, runOuts: [], quotas: {}, alerts: {}, files: {} })

/** an alert key (`provider|window`) with its provider renamed, when the provider has a new name */
const renamedAlert = (key: string) => {
  const bar = key.indexOf('|')
  const name = bar < 0 ? undefined : RENAMED_PROVIDERS[key.slice(0, bar)]
  return name ? `${name}${key.slice(bar)}` : key
}

/** a CLI's name in a key where the log names it another way (Claude Code's reader is claude-code) */
const CLI_ALIAS: Record<string, string> = { 'claude-code': 'claude' }
/** the harnesses that run several providers' models: their keys are harness.provider/model (pi.spark/qwen…) */
const MULTI_PROVIDER = ['pi', 'opencode']

/** a model's key, provider/model. A single-account CLI is its own provider (claude/claude-opus-5-5, codex/…, agy/…); pi and
 *  OpenCode name their providers in their model ids (pi.spark/qwen…, opencode.opencode/minimax…), so their key is the
 *  harness and a dot in front of that id, and a model with no provider part is harness/name (pi/unknown). Any other CLI is
 *  cli/name. A model the logs don't name is "unknown" */
export function modelKey(cli: string, model?: string): string {
  const name = model && model !== 'default' ? model : 'unknown'
  const harness = CLI_ALIAS[cli] ?? cli
  if (MULTI_PROVIDER.includes(harness)) return name.includes('/') ? `${harness}.${name}` : `${harness}/${name}`
  // agy's effort is in its model id (gemini-3.8-flash-low): the key is the model without it, as the menus offer it
  if (harness === 'agy') return `agy/${agyBaseId(name)}`
  return `${harness}/${name}`
}

/**
 * A key from before the harness prefix, in the harness form. Its own provider says the harness where it can: agy's keys and
 * pi's default (pi/…) were in that form already, `opencode/…` was OpenCode's own Zen models (its default too), `anthropic/…`
 * Claude Code's and `openai/…` Codex's, unless the chat ran pi or OpenCode (their own Anthropic or OpenAI keys); any other
 * provider was pi's or OpenCode's: the chat's, when it is one of the two, else pi's. `kind` is the chat's CLI now, which may
 * not be the one it ran then: it only decides what the key leaves open (a chat moved from OpenCode to pi keeps its Zen key)
 */
export function rekey(old: string, kind?: string): string {
  const provider = providerOf(old)
  if (provider.includes('.') || ['claude', 'codex', 'agy', 'pi'].includes(provider) || provider.startsWith('claude-')) return old
  if (provider === 'opencode') return modelKey('opencode', old === 'opencode/unknown' ? 'unknown' : old)
  const multi = kind && MULTI_PROVIDER.includes(kind) ? kind : undefined
  if (provider === 'anthropic' || provider === 'openai') return multi ? `${multi}.${old}` : modelKey(provider === 'anthropic' ? 'claude' : 'codex', modelOf(old))
  return `${multi ?? 'pi'}.${old}`
}

/** a key's harness: the part before the first "." (pi in pi.spark/…), or its single-account CLI (claude in claude/…) */
export const harnessOf = (provider: string) => (provider.includes('.') ? provider.slice(0, provider.indexOf('.')) : provider)

/** a provider's part after its harness (spark in pi.spark), or the whole provider for a single-account CLI */
export const providerPart = (provider: string) => (provider.includes('.') ? provider.slice(provider.indexOf('.') + 1) : provider)

/** a model key's provider: the prefix before the first "/" */
export const providerOf = (key: string) => (key.includes('/') ? key.slice(0, key.indexOf('/')) : key)

/** a model key's model id (the rest after the provider) */
export const modelOf = (key: string) => (key.includes('/') ? key.slice(key.indexOf('/') + 1) : '')

/** whether a provider or model is out right now. An answer after the run-out (the return watch's back or a probe's
 *  ok, passed as backAt) decides first: the provider speaks for itself now, whatever reset it had promised. A call of it
 *  that went through after the run-out (successAfter) is the same kind of answer, and it decides before a reset the
 *  run-out named too: a call in a later hour than the run-out is the provider working again, whatever was promised. Else
 *  a known reset decides (out until it), and without one it is out, as the run-out said. The last run-out is the one
 *  that counts. */
export function outState(runOuts: RunOut[], successAfter: (at: number) => boolean, now: number, backAt?: number): { out: boolean; last?: RunOut } {
  const last = runOuts.reduce<RunOut | undefined>((a, r) => (!a || r.at > a.at ? r : a), undefined)
  if (!last) return { out: false }
  if (backAt !== undefined && backAt >= last.at) return { out: false, last }
  if (successAfter(last.at)) return { out: false, last }
  if (last.resetAt !== undefined) return { out: last.resetAt > now, last }
  return { out: true, last }
}

export class UsageLedger {
  private data: Stored
  private timer?: ReturnType<typeof setTimeout>
  private dirty = false
  /** the current write delay, grown while events keep arriving and reset after a quiet spell (see the constants above) */
  private delay = SAVE_AFTER_MIN
  /** when save() was last called: a gap of at least `delay` says the trickle stopped */
  private lastSave = 0

  /** dir: where usage.json is kept (Shepherdr's home by default); memory: nothing is written (the demo's world) */
  constructor(
    private dir: string = home(),
    private memory = false,
  ) {
    this.data = memory ? fresh() : readJson<Stored>('usage.json', fresh(), dir)
    for (const k of ['usage', 'chats', 'seen', 'quotas', 'alerts', 'files'] as const) this.data[k] ??= {}
    this.data.runOuts ??= []
    this.migrate()
    this.prune(Date.now())
  }

  /** a file from before the harness keys (no version, or 1): its counts and log positions are emptied, so the feed reads every
   *  log again, its quotas and alerts take the new names, and its run-outs wait for migrateRunOuts (which makes it version 2) */
  private migrate() {
    if ((this.data.version ?? 1) >= VERSION) return
    this.data.usage = {}
    this.data.chats = {}
    this.data.seen = {}
    this.data.files = {}
    delete this.data.backfilled
    this.data.quotas = Object.fromEntries(Object.entries(this.data.quotas).map(([k, q]) => [RENAMED_PROVIDERS[k] ?? k, q]))
    this.data.alerts = Object.fromEntries(Object.entries(this.data.alerts).map(([k, at]) => [renamedAlert(k), at]))
    this.save()
  }

  /** the run-outs of a file from before the harness keys, re-keyed as the CLI of their chat writes them (kindOfChat: the chat's
   *  agent kind now, from its record: rekey says when it decides). Then the file is version 2 */
  migrateRunOuts(kindOfChat: (chat: string) => string | undefined) {
    if ((this.data.version ?? 1) >= VERSION) return
    this.data.runOuts = this.data.runOuts.map((r) => ({ ...r, key: rekey(r.key, kindOfChat(r.chat)) }))
    this.data.version = VERSION
    this.save()
  }

  /** counts one model call of a chat, once: false when it was counted already, or is older than the window */
  count(chat: string, key: string, c: { id: string; at: number; tokens: number; cost?: number }, now = Date.now()): boolean {
    if (c.at < now - KEEP_USAGE || c.tokens <= 0) return false
    const seen = (this.data.seen[chat] ??= {})
    if (Object.hasOwn(seen, c.id)) return false
    const hour = Math.floor(c.at / HOUR)
    seen[c.id] = hour
    const b = ((this.data.usage[key] ??= {})[hour] ??= { tokens: 0, calls: 0 })
    b.tokens += c.tokens
    b.calls += 1
    if (c.cost !== undefined) b.cost = (b.cost ?? 0) + c.cost
    let chatRec = this.data.chats[chat]
    if (!chatRec) {
      chatRec = { tokens: 0, calls: 0, at: c.at }
      this.data.chats[chat] = chatRec
    }
    chatRec.tokens += c.tokens
    chatRec.calls += 1
    if (c.cost !== undefined) chatRec.cost = (chatRec.cost ?? 0) + c.cost
    if (c.at > chatRec.at) chatRec.at = c.at
    this.save()
    return true
  }

  /** one chat's totals since counting began for it (0s when it has none), kept until 35 days after its last call: the
   *  task row and the per-space rollup read this */
  chatUsage(chat: string): UsageTotals {
    const t = this.data.chats[chat]
    return t ? { tokens: t.tokens, calls: t.calls, ...(t.cost !== undefined ? { cost: t.cost } : {}) } : { tokens: 0, calls: 0 }
  }

  /** every chat's totals with its last call's time, for the summary's per-space rollup */
  allChats(): [string, ChatTotals][] {
    return Object.entries(this.data.chats)
  }

  /** a run-out, once per chat and time. `wasOut`: its provider was out already before it (the caller alerts only the
   *  first of an outage) */
  runOut(r: RunOut, now = Date.now()): { wasOut: boolean; added: boolean } {
    const wasOut = this.outOf(providerOf(r.key), now).out
    if (r.at < now - KEEP_RUNOUTS || this.data.runOuts.some((x) => x.chat === r.chat && x.at === r.at)) return { wasOut, added: false }
    this.data.runOuts.push(r)
    this.save()
    return { wasOut, added: true }
  }

  /** the run-outs of the keys matching `match`, the newest last */
  runOuts(match: (key: string) => boolean): RunOut[] {
    return this.data.runOuts.filter((r) => match(r.key)).sort((a, b) => a.at - b.at)
  }

  /** whether a provider (or, with `model`, one of its model keys) is out right now: outState over its run-outs, where a
   *  call of it after one counts as its answer */
  outOf(provider: string, now: number, backAt?: number, model?: string): { out: boolean; last?: RunOut } {
    const match = (k: string) => (model ? k === model : providerOf(k) === provider)
    const lastHour = this.lastCallHour(match)
    return outState(this.runOuts(match), (at) => lastHour > Math.floor(at / HOUR), now, backAt)
  }

  /** what each model key used between two moments, in whole hours (the hours `from` and `to` fall in count; `to` left out
   *  is now and after, what `byKey` alone sums) */
  byKey(from: number, to = Number.POSITIVE_INFINITY): Map<string, UsageTotals> {
    const out = new Map<string, UsageTotals>()
    const first = Math.floor(from / HOUR)
    const last = Math.floor(to / HOUR)
    for (const [key, hours] of Object.entries(this.data.usage)) {
      const t: UsageTotals = { tokens: 0, calls: 0 }
      for (const [h, b] of Object.entries(hours)) {
        if (Number(h) < first || Number(h) > last) continue
        t.tokens += b.tokens
        t.calls += b.calls
        if (b.cost !== undefined) t.cost = (t.cost ?? 0) + b.cost
      }
      if (t.calls) out.set(key, t)
    }
    return out
  }

  /** the totals of several model keys added up */
  sum(list: UsageTotals[]): UsageTotals {
    const t: UsageTotals = { tokens: 0, calls: 0 }
    for (const x of list) {
      t.tokens += x.tokens
      t.calls += x.calls
      if (x.cost !== undefined) t.cost = (t.cost ?? 0) + x.cost
    }
    return t
  }

  /** what the keys matching `match` used between two moments, in whole hours (the hours `from` and `to` fall in count) */
  between(match: (key: string) => boolean, from: number, to: number): UsageTotals {
    const first = Math.floor(from / HOUR)
    const last = Math.floor(to / HOUR)
    const t: UsageTotals = { tokens: 0, calls: 0 }
    for (const [key, hours] of Object.entries(this.data.usage)) {
      if (!match(key)) continue
      for (const [h, b] of Object.entries(hours)) {
        if (Number(h) < first || Number(h) > last) continue
        t.tokens += b.tokens
        t.calls += b.calls
        if (b.cost !== undefined) t.cost = (t.cost ?? 0) + b.cost
      }
    }
    return t
  }

  /** the latest hour a call of the keys matching `match` was counted in (0: none) */
  private lastCallHour(match: (key: string) => boolean): number {
    let last = 0
    for (const [key, hours] of Object.entries(this.data.usage)) {
      if (!match(key)) continue
      for (const [h, b] of Object.entries(hours)) if (b.calls && Number(h) > last) last = Number(h)
    }
    return last
  }

  /** a provider's quota figure as it was last set (4b's read), or none */
  quota(provider: string): QuotaFigure | undefined {
    return this.data.quotas[provider]
  }

  /** sets (or with none, clears) a provider's quota figure */
  setQuota(provider: string, q: QuotaFigure | undefined) {
    if (q) this.data.quotas[provider] = q
    else delete this.data.quotas[provider]
    this.save()
  }

  /** a quota window's alert state: the moment it alerted for (0 for a window with none), or none while it is armed */
  alerted(key: string): number | undefined {
    return this.data.alerts[key]
  }

  /** sets (or with none, re-arms) a quota window's alert state (quotas.ts) */
  setAlerted(key: string, at: number | undefined) {
    if (at === undefined) delete this.data.alerts[key]
    else this.data.alerts[key] = at
    this.save()
  }

  /** where a log file's reading stands (usage-feed.ts), or none for a file not read yet */
  position(file: string): { ino: number; offset: number } | undefined {
    return this.data.files[file]
  }

  setPosition(file: string, p: { ino: number; offset: number }) {
    this.data.files[file] = p
    this.save()
  }

  /** keeps the positions of the files given, and forgets the rest (their chats are gone from the agents' records) */
  keepFiles(files: Set<string>) {
    const gone = Object.keys(this.data.files).filter((f) => !files.has(f))
    if (!gone.length) return
    for (const f of gone) delete this.data.files[f]
    this.save()
  }

  /** keeps the totals of the chats given, and forgets the rest: their tasks (or spaces) are gone from the agents'
   *  records, so a deleted task's chat does not keep its row in this bounded map forever (usage-feed.ts) */
  keepChats(chats: Set<string>) {
    const gone = Object.keys(this.data.chats).filter((c) => !chats.has(c))
    if (!gone.length) return
    for (const c of gone) delete this.data.chats[c]
    this.save()
  }

  /** the first read of every log is done: the backfill is not run again */
  get backfilled(): number | undefined {
    return this.data.backfilled
  }

  markBackfilled(at = Date.now()) {
    if (this.data.backfilled !== undefined) return
    this.data.backfilled = at
    this.save()
  }

  /** drops what is older than the windows: buckets and ids past KEEP_USAGE, run-outs past KEEP_RUNOUTS */
  prune(now: number) {
    const cutHour = Math.floor((now - KEEP_USAGE) / HOUR)
    for (const [key, hours] of Object.entries(this.data.usage)) {
      for (const h of Object.keys(hours)) if (Number(h) < cutHour) delete hours[h]
      if (!Object.keys(hours).length) delete this.data.usage[key]
    }
    for (const [chat, ids] of Object.entries(this.data.seen)) {
      for (const [id, h] of Object.entries(ids)) if (h < cutHour) delete ids[id]
      if (!Object.keys(ids).length) delete this.data.seen[chat]
    }
    // a chat whose last call was before the window's start is gone, whatever its older calls or ids: its totals are
    // dropped with its ids on the same 35-day clock; a chat still called inside it keeps the totals of all its calls
    for (const [chat, t] of Object.entries(this.data.chats)) if (t.at < now - KEEP_USAGE) delete this.data.chats[chat]
    this.data.runOuts = this.data.runOuts.filter((r) => r.at >= now - KEEP_RUNOUTS)
  }

  /** writes what changed, now (a test, the end of a run) or with the next save. Compact JSON: the 5.5 MB store is
   *  rewritten often, and indentation makes both the stringify and the file several times larger. */
  flush(now = Date.now()) {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.dirty || this.memory) return
    this.dirty = false
    this.prune(now)
    writeJson('usage.json', this.data, this.dir, true)
  }

  stop() {
    this.flush()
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
      this.flush(at)
      if (busy) this.delay = Math.min(this.delay * 2, SAVE_AFTER_MAX)
    }, this.delay)
    this.timer.unref?.()
  }
}

/** the periods Settings → Models → Limits & usage sums a row's requests, tokens and cost over. `all`: everything the ledger
 *  keeps (KEEP_USAGE, 35 days). A day is a local day: the machine's own time zone, or the one Settings sets, and its bounds
 *  are that day's midnight to the next one's there */
export type UsagePeriodKind = 'today' | 'yesterday' | 'd7' | 'd35' | 'all' | 'day' | 'range'
export interface UsagePeriod {
  kind: UsagePeriodKind
  /** the local day (YYYY-MM-DD) for `day` and `range`, the first one for a range; none for a preset */
  from?: string
  /** the local day a `range` ends on (YYYY-MM-DD; a `day` ends on `from`) */
  to?: string
}
/** what a period works out to: its bounds (whole hours count whole, so they are widened to the hours they fall in), and the
 *  days a screen may pick from (the oldest inside the ledger's window, today's newest) */
export interface UsageWindow {
  from: number
  to: number
  first: string
  last: string
}

const DAY = 86_400_000

/** a zone's offset at a moment, in ms (its wall clock then, read as if it were UTC) */
export function zoneOffset(zone: string, at: number): number {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const p = Object.fromEntries(f.formatToParts(new Date(at)).map((x) => [x.type, x.value]))
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - at
}

/** the moment a local day (YYYY-MM-DD) starts in a zone: its midnight. Read as a UTC date and shifted by the zone's offset
 *  there, twice (the offset the first guess lands in, then the one where that guess is, a day a zone's clocks skip) */
export function dayStart(day: string, zone: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const utc = Date.UTC(y, m - 1, d)
  const guess = utc - zoneOffset(zone, utc)
  return utc - zoneOffset(zone, guess)
}

/** a moment as the local day (YYYY-MM-DD) it falls in, in a zone */
export function dayOf(at: number, zone: string): string {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  return f.format(new Date(at))
}

/** the local day n days after (or, negative, before) one (YYYY-MM-DD); counted on UTC dates, which no zone's clocks skip */
export function dayShift(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d) + n * DAY).toISOString().slice(0, 10)
}

/** whether a text is a local day (YYYY-MM-DD) a calendar can hold */
export function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  return dayShift(text, 0) === text
}

/** the periods a screen offers, in words ("Today", "Yesterday", "Last 7 days", "Last 35 days"), and the day a chosen period
 *  names for its header */
export const PERIOD_WORDS: Record<Exclude<UsagePeriodKind, 'day' | 'range'>, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  d7: 'Last 7 days',
  d35: 'Last 35 days',
  all: 'Last 35 days',
}

/** a period in words, as the column's header names it: "Today", "Thu 3 Dec", "Thu 3 Dec – Fri 4 Dec" */
export function periodWords(p: UsagePeriod, zone: string, now = Date.now()): string {
  if (p.kind === 'day') return dayName(p.from && isDay(p.from) ? p.from : dayOf(now, zone))
  if (p.kind === 'range') {
    const from = p.from && isDay(p.from) ? p.from : dayOf(now, zone)
    const to = p.to && isDay(p.to) && p.to >= from ? p.to : from
    return from === to ? dayName(from) : `${dayName(from)} – ${dayName(to)}`
  }
  return PERIOD_WORDS[p.kind]
}

/** what a period works out to on this machine's clock: the moments its rows sum over, and the days a screen may pick (from
 *  the ledger's window to today, both in `zone`). A day the ledger no longer reaches starts at the window's own start: a
 *  day is offered only when it is inside the window, and the bounds are whole hours in any case. */
export function usageWindow(p: UsagePeriod, now: number, zone: string): UsageWindow {
  const today = dayOf(now, zone)
  const oldest = Math.max(now - KEEP_USAGE, 0)
  const first = dayOf(oldest, zone)
  const last = today
  const bounds = (from: number, to: number) => ({ from: Math.max(from, oldest), to: Math.min(to, now) })
  switch (p.kind) {
    case 'today':
      return { ...bounds(dayStart(today, zone), now), first, last }
    case 'yesterday': {
      const y = dayShift(today, -1)
      return { ...bounds(dayStart(y, zone), dayStart(today, zone) - 1), first, last }
    }
    case 'd7':
      return { ...bounds(dayStart(dayShift(today, -6), zone), now), first, last }
    case 'd35':
    case 'all':
      return { ...bounds(oldest, now), first, last }
    case 'day': {
      const day = p.from && isDay(p.from) ? p.from : today
      return { ...bounds(dayStart(day, zone), dayStart(dayShift(day, 1), zone) - 1), first, last }
    }
    case 'range': {
      const from = p.from && isDay(p.from) ? p.from : today
      const to = p.to && isDay(p.to) && p.to >= from ? p.to : from
      return { ...bounds(dayStart(from, zone), dayStart(dayShift(to, 1), zone) - 1), first, last }
    }
  }
}

/** a period as written in a request, or the default (all of what the ledger keeps): a kind this version knows, and days a
 *  calendar can hold; anything else is no period at all */
export function periodOf(raw: unknown): UsagePeriod | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as { kind?: unknown; from?: unknown; to?: unknown }
  const kind = r.kind
  if (kind !== 'today' && kind !== 'yesterday' && kind !== 'd7' && kind !== 'd35' && kind !== 'all' && kind !== 'day' && kind !== 'range') return undefined
  const from = typeof r.from === 'string' && isDay(r.from) ? r.from : undefined
  const to = typeof r.to === 'string' && isDay(r.to) ? r.to : undefined
  if ((kind === 'day' || kind === 'range') && !from) return undefined
  return { kind, ...(from ? { from } : {}), ...(to && kind === 'range' ? { to } : {}) }
}
