// An agent's activity, from its log's events: each turn's steps (a few rows in plain words in the chat), the turn it is on now,
// and the work it started in the background that still runs. Raw output, and a background job's own steps, are read
// only when the human opens them, from where they are: a line of a log, a shell's output file, a subagent's own log.
import { closeSync, openSync, readdirSync, readlinkSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { glance, rowsOf } from '../../shared/activity.ts'
import type { Job, Step, TurnActivity } from '../../shared/types.ts'
import { allClaudeHomes, isClaude } from './cli-accounts.ts'
import type { Headless } from './readers/background.ts'
import { claudeProjectDir, codexHome, findAgyLog, findOpencodeLog, findPiLog, logKind } from './readers/find.ts'
import { ClaudeReader, LogTail, readerFor } from './readers/index.ts'
import type { LogEvent, OutputAt } from './readers/types.ts'

export type StepRec = Step & { where?: OutputAt }

/** one turn: when it began and ended, its steps, and the messages that make it seen (what began it, its last reply) */
export interface Turn {
  id: string
  at: number
  end?: number
  steps: StepRec[]
  /** the last reply of the turn (an agent event's id): its rows sit just before it */
  reply?: string
  /** the human's message that began it (a user event's id) */
  asked?: string
}

/** background work from the log: what it is and where to read it */
export interface JobRec extends Job {
  log?: string
  output?: string
}

/** a turn as the chat draws it: the rows that say most, and the step on now while it runs */
export function lineOf(t: Turn, live = false): TurnActivity {
  const steps = t.steps.map(shown)
  const failed = steps.filter((s) => s.failed).length
  const now = live ? (t.steps.findLast((s) => !s.end) ?? t.steps.at(-1)) : undefined
  return { id: t.id, at: t.at, end: live ? undefined : t.end, ...glance(rowsOf(steps)), steps: steps.length, now: now && shown(now), failed: failed || undefined }
}

/** a step as the screen gets it: where its output is stays here */
export const shown = ({ where, ...s }: StepRec): Step => ({ ...s, output: !!where || undefined })

/**
 * Turns and background work from a chat's events, in order. A turn starts at its turn-start (or its first step where a
 * CLI marks no turns) and ends at its turn-end, the next turn's start or a new session. A step-end with `drop` takes its
 * stand-in step away. Background work is what started and has not said it is over, in the session it runs in now.
 */
export function activityOf(ev: LogEvent[]): { turns: Turn[]; open?: Turn; jobs: JobRec[] } {
  const turns: Turn[] = []
  let cur: Turn | undefined
  const byId = new Map<string, { t: Turn; s: StepRec }>()
  const jobs = new Map<string, JobRec>()
  const close = (at?: number) => {
    if (!cur) return
    cur.end = at ?? Math.max(cur.at, ...cur.steps.map((s) => s.end ?? s.at))
    turns.push(cur)
    cur = undefined
  }
  for (const e of ev) {
    switch (e.kind) {
      case 'session':
        close()
        jobs.clear()
        break
      case 'turn-start':
        close(e.at)
        cur = { id: e.id, at: e.at, steps: [] }
        break
      case 'turn-end':
        if (cur) close(e.at)
        break
      case 'user':
      // a message from another agent opens a turn the agent answers, as one of yours does
      case 'peer':
        if (cur && !cur.asked && !cur.steps.length) cur.asked = e.id
        break
      case 'agent':
        if (cur) cur.reply = e.id
        break
      case 'step': {
        if (byId.has(e.id)) break
        cur ??= { id: `turn-${e.id}`, at: e.at, steps: [] }
        const { kind: _k, step, out, ...rest } = e
        const s: StepRec = { ...rest, kind: step, where: out }
        cur.steps.push(s)
        byId.set(e.id, { t: cur, s })
        break
      }
      case 'step-end': {
        const x = byId.get(e.id)
        if (!x) break
        if (e.drop) {
          x.t.steps.splice(x.t.steps.indexOf(x.s), 1)
          byId.delete(e.id)
        } else Object.assign(x.s, { end: e.at, failed: e.failed, where: e.out ?? x.s.where }, e.result ? { result: e.result } : {})
        break
      }
      case 'job':
        jobs.set(e.id, { id: e.id, kind: e.job, title: e.title, at: e.at, log: e.log, output: e.output, more: e.log ? 'steps' : e.output ? 'output' : undefined })
        break
      case 'job-end':
        jobs.delete(e.id)
        break
    }
  }
  return { turns, open: cur, jobs: [...jobs.values()] }
}

/* ---------- reading what was left in files ---------- */

const MAX_LINE = 8 << 20

/** the line of a file that starts at this offset */
export function lineAt(file: string, offset: number): string | undefined {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return undefined
  }
  try {
    const parts: Buffer[] = []
    let pos = offset
    let size = 0
    while (size < MAX_LINE) {
      const buf = Buffer.alloc(64 << 10)
      const got = readSync(fd, buf, 0, buf.length, pos)
      if (got <= 0) break
      const nl = buf.subarray(0, got).indexOf(10)
      parts.push(buf.subarray(0, nl < 0 ? got : nl))
      size += nl < 0 ? got : nl
      if (nl >= 0) break
      pos += got
    }
    return Buffer.concat(parts).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

/** the last bytes of a file, from a whole line on */
export function tailOf(file: string, bytes = 32 << 10): string | undefined {
  let fd: number
  try {
    const size = statSync(file).size
    fd = openSync(file, 'r')
    try {
      const from = Math.max(0, size - bytes)
      const buf = Buffer.alloc(size - from)
      const got = readSync(fd, buf, 0, buf.length, from)
      const text = buf.subarray(0, got).toString('utf8')
      return from ? text.slice(text.indexOf('\n') + 1) : text
    } finally {
      closeSync(fd)
    }
  } catch {
    return undefined
  }
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\r/g

/** output as it reads: no colour codes, at most its last 400 lines */
export function cutOutput(text: string): { output: string; cut?: boolean } {
  const lines = text.replace(ANSI, '').replace(/\s+$/, '').split('\n')
  const cut = lines.length > 400
  let output = lines.slice(-400).join('\n')
  if (output.length > 40_000) output = output.slice(-40_000)
  return { output, cut: cut || output.length < text.length - 2000 || undefined }
}

/** the last line a shell printed, for a background job's line */
export function lastLine(file: string): string | undefined {
  const t = tailOf(file, 4096)
  const l = t
    ?.replace(ANSI, '')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
    .at(-1)
  return l ? (l.length > 120 ? `${l.slice(0, 119)}…` : l) : undefined
}

type Json = any

const textOf = (c: Json): string =>
  typeof c === 'string'
    ? c
    : Array.isArray(c)
      ? c
          .map((b: Json) => (typeof b === 'string' ? b : b?.type === 'text' || b?.type === 'input_text' ? (b.text ?? '') : ''))
          .filter(Boolean)
          .join('\n')
      : ''

/** an edit's change as a diff, from Claude Code's record of it: its hunks, or a new file's lines */
function diffOf(r: Json): string | undefined {
  if (Array.isArray(r?.structuredPatch) && r.structuredPatch.length)
    return r.structuredPatch.map((h: Json) => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...(Array.isArray(h.lines) ? h.lines : [])].join('\n')).join('\n')
  if (r?.type === 'create' && typeof r.content === 'string')
    return r.content
      .split('\n')
      .map((x: string) => `+${x}`)
      .join('\n')
  return undefined
}

/** a step's raw output, from the log line that holds it: Claude Code's tool result, Codex's item or call output */
export function outputAt(where: OutputAt, id: string): string | undefined {
  const raw = lineAt(where.file, where.offset)
  if (!raw) return undefined
  let l: Json
  try {
    l = JSON.parse(raw)
  } catch {
    return undefined
  }
  // agy: the output of a tool call the mirror (agy.ts) wrote on its line, and for a call that failed, why it failed first
  if (l?.kind === 'tool') {
    const said = [l.error, l.output].filter((x): x is string => typeof x === 'string' && x !== '')
    return said.length ? said.join('\n\n') : undefined
  }
  // OpenCode: the tool part of an assistant row copied from its session database; the step id ends in the part's index
  if (l?.type === 'assistant' && Array.isArray(l.data?.content)) {
    const part = l.data.content[Number(/-(\d+)$/.exec(id)?.[1])]
    if (part?.type === 'tool') {
      const state = part.state ?? part
      return typeof state.output === 'string' ? state.output : undefined
    }
  }
  // pi: the tool result message that ends a step
  if (l?.type === 'message' && l.message?.role === 'toolResult') return textOf(l.message.content)
  // Claude Code: the result of that tool call
  const blocks: Json[] = Array.isArray(l?.message?.content) ? l.message.content : []
  const r = blocks.find((b) => b?.type === 'tool_result' && b.tool_use_id === id)
  if (r) return diffOf(l.toolUseResult) ?? textOf(r.content)
  // Codex: the item, or the call's output
  const p = l?.payload
  const it = p?.item
  if (it?.type === 'CommandExecution') return String(it.aggregated_output ?? '')
  if (it?.type === 'FileChange')
    return Object.entries(it.changes ?? {})
      .map(([f, c]: [string, Json]) => `${f}\n${c?.unified_diff ?? c?.content ?? ''}`)
      .join('\n\n')
  if (it?.type === 'McpToolCall') return textOf(it.result?.content) || JSON.stringify(it.result ?? '', null, 1)
  if (it) return JSON.stringify(it, null, 1)
  if (p?.output !== undefined) return typeof p.output === 'string' ? p.output : textOf(p.output)
  return undefined
}

/* ---------- a background job's own log ---------- */

/** Codex's log of a thread (a subagent's), by its id: ~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl */
export function codexThreadLog(id: string): string | undefined {
  const root = join(codexHome(), 'sessions')
  const ls = (d: string) => {
    try {
      return readdirSync(d).sort().reverse()
    } catch {
      return []
    }
  }
  // newest days first: a subagent runs now
  for (const y of ls(root).slice(0, 2))
    for (const m of ls(join(root, y)).slice(0, 2))
      for (const d of ls(join(root, y, m)).slice(0, 3)) {
        const f = ls(join(root, y, m, d)).find((n) => n.endsWith(`${id}.jsonl`))
        if (f) return join(root, y, m, d, f)
      }
  return undefined
}

/** each job's own log, read on as it grows: its steps, and the step it is on */
export class JobLogs {
  private logs = new Map<string, { tail: LogTail; ev: LogEvent[]; used: number }>()

  /** its steps so far (the newest `max`), and how many came before them */
  steps(file: string, max = 300): { steps: Step[]; more?: number } {
    const { turns, open } = activityOf(this.read(file))
    const all = [...turns, ...(open ? [open] : [])].flatMap((t) => t.steps)
    return { steps: all.slice(-max).map(shown), more: all.length > max ? all.length - max : undefined }
  }

  /** the step it is on now, in words */
  now(file: string): string | undefined {
    const ev = this.read(file)
    const s = ev.findLast((e) => e.kind === 'step')
    if (!s || s.kind !== 'step') return undefined
    const over = s.end !== undefined || ev.some((e) => e.kind === 'step-end' && e.id === s.id)
    return over ? s.title : s.doing
  }

  private read(file: string): LogEvent[] {
    let l = this.logs.get(file)
    if (!l) {
      // claude paths (a subagent's own log among them) keep the step-only reader; the other stores pick theirs by folder
      const kind = logKind(file)
      const reader = file.includes('/subagents/') || !kind || isClaude(kind) ? new ClaudeReader(true) : readerFor(kind)!
      l = { tail: new LogTail(file, reader), ev: [], used: 0 }
      this.logs.set(file, l)
      // a few logs at a time: the oldest read goes
      if (this.logs.size > 40) this.logs.delete(this.logs.keys().next().value!)
    }
    l.used = Date.now()
    // a piece at a time: a long log is read on over the next looks (the chat looks once a second)
    const starts = l.tail.restarts
    const fresh = l.tail.read(4 << 20)
    // a log read again from its start under us (a store's mirror written again whole): its steps are said again, so what was
    // read of it before goes
    if (l.tail.restarts !== starts) l.ev = []
    if (fresh.length) l.ev.push(...fresh.filter((e) => e.kind === 'step' || e.kind === 'step-end' || e.kind === 'turn-start' || e.kind === 'turn-end'))
    return l.ev
  }
}

/* ---------- a headless agent it runs ---------- */

/** the CLIs a headless one-shot can be, as readers/background.ts's headless() names them */
const HEADLESS = ['codex', 'claude', 'pi', 'opencode', 'agy']

/** the CLI's own word in a headless command and where it is (past node/bun, which run the CLI's script) */
function headlessBin(argv: string[]): { at: number; cli: string } {
  const bin = (i: number) => argv[i]?.split('/').at(-1) ?? ''
  const at = /^(node|bun|deno)$/.test(bin(0)) ? 1 : 0
  return { at, cli: bin(at).replace(/\.(js|mjs|cjs)$/, '') }
}

/**
 * The log a headless CLI writes. Claude Code and Codex write a jsonl under their own home: the one held open, else
 * (Claude writes and closes it) the newest in its project folder since it started that isn't its agent's own. pi writes
 * one file per run under its sessions folder; OpenCode's run is a row in its database, mirrored into ours; agy's is a
 * conversation in its store, mirrored too. agy's kept ids (headless.json) are written only when one of Shepherdr's own
 * headless runs finishes (agy.ts keepHeadless), so a run still going has no id there and its cwd conversation is the
 * only one findable; where a store holds nothing for this run, the job's row has no steps to show. The proc root is a
 * parameter so a test can give the run a fake one.
 */
function headlessLog(h: Headless, own: string[], proc = '/proc'): string | undefined {
  if (!h.pid) return undefined
  const { cli } = headlessBin(h.argv)
  try {
    const cwd = () => readlinkSync(`${proc}/${h.pid}/cwd`)
    if (cli === 'pi') return findPiLog(cwd(), h.at)
    if (cli === 'opencode') return findOpencodeLog(cwd(), h.at)
    if (cli === 'agy') return findAgyLog(cwd(), h.at)
    const ours = (f: string) => f.endsWith('.jsonl') && (f.startsWith(join(codexHome(), 'sessions')) || allClaudeHomes().some((homeDir) => f.startsWith(join(homeDir, 'projects'))))
    for (const fd of readdirSync(`${proc}/${h.pid}/fd`)) {
      try {
        const f = readlinkSync(`${proc}/${h.pid}/fd/${fd}`)
        if (ours(f)) return f
      } catch {
        /* closed meanwhile */
      }
    }
    let best: { f: string; t: number } | undefined
    for (const homeDir of allClaudeHomes()) {
      const dir = claudeProjectDir(cwd(), homeDir)
      let names: string[]
      try {
        names = readdirSync(dir)
      } catch {
        continue
      }
      for (const n of names) {
        const f = join(dir, n)
        if (!n.endsWith('.jsonl') || own.includes(f)) continue
        const t = statSync(f).mtimeMs
        if (t >= h.at - 5000 && (!best || t > best.t)) best = { f, t }
      }
    }
    return best?.f
  } catch {
    return undefined
  }
}

/** what it is in a few words: "codex exec: Review this change…", "opencode run: …", "pi -p: …" */
function headlessTitle(argv: string[]): string {
  const { at, cli } = headlessBin(argv)
  const name = HEADLESS.includes(cli) ? cli : 'agent'
  const how = name === 'codex' ? 'exec' : name === 'opencode' ? 'run' : '-p'
  // its prompt: its longest word that is no flag
  const prompt = argv
    .slice(at + 1)
    .filter((a) => !a.startsWith('-') && a.length > 12)
    .sort((a, b) => b.length - a.length)[0]
  const words = prompt?.replace(/\s+/g, ' ').trim()
  return `${name} ${how}${words ? `: ${words.length > 60 ? `${words.slice(0, 59)}…` : words}` : ''}`
}

/** a headless CLI its agent runs (a reviewer), as background work; its log, where it can be found, gives its steps */
export function headlessJob(h: Headless, own: string[], proc = '/proc'): JobRec {
  const log = headlessLog(h, own, proc)
  return { id: `headless-${h.pid ?? h.argv.join(' ').slice(0, 60)}`, kind: 'headless', title: headlessTitle(h.argv), at: h.at, log, more: log ? 'steps' : undefined }
}
