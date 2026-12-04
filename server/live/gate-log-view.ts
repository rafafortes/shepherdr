// The live output of a merge run (the gate, or the pre-flight) as the web app shows it: the file the gate wrote,
// read-only, cut to the window asked for. The name — never a path — is what the caller gives; the folder it is read
// from is Shepherdr's own gates folder, so a log outside it can never be read, whatever the name says. Names this
// code writes are what are read at all: anything else is refused, and a missing or gone file is said to be gone.
import { existsSync, readdirSync, realpathSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseGateLogName } from './engine/gate-log.ts'
import type { GateLogView } from '../../shared/types.ts'

/** the default window: the last lines of a log, shown as the tail */
export const GATE_TAIL = 100
/** the hard bound of one window, in lines: a phone's screen and a slow phone should never be handed a whole log */
export const GATE_LINES = 100
/** the hard bound of one window, in bytes of plain text (the log, ANSI codes stripped) */
export const GATE_BYTES = 64 * 1024
/** how much text the cache may hold in total: a many-MB log is not carried for every poll */
export const GATE_CACHE_MAX = 4 * 1024 * 1024

/** ANSI escape sequences and the control characters, out of a log: the app shows plain text, never colour codes */
export const stripAnsi = (text: string): string =>
  text
    // CSI sequences: ESC [ ... (with private-mode designators)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to strip the sequences
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    // OSC sequences: ESC ] ... BEL or ESC \\
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to strip the sequences
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    // the charset forms: ESC + designator + one printable byte
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to strip the sequences
    .replace(/\x1b[\x21-\x3f][ -~]/g, '')
    // two-character sequences: ESC + one character
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to strip the sequences
    .replace(/\x1b[ -~]/g, '')
    // C1 controls (designator + sequence)
    .replace(/\u009b[0-9;?]*[ -/]*[@-~]/g, '')
    // control characters, kept as newlines and tabs
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to drop them
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')

/** a bare file name for a log inside the gates folder: anything that is not one of the names this code writes is a
 *  refusal, not a try; a name whose file is gone comes back null, a missing file is a log with nothing in it */
export const resolveGateLogName = (dir: string, name: string): string | null => {
  if (!name || name.includes('/') || name.includes('\\') || name.includes('\0') || name.includes('..')) throw new Error(`Not a gate log's name: ${name}`)
  if (!parseGateLogName(name)) throw new Error(`Not a gate log's name: ${name}`)
  let file: string
  try {
    file = realpathSync(join(dir, name))
  } catch {
    // a file that is gone is not a refusal
    return null
  }
  const root = realpathSync(dir)
  if (file !== join(root, name)) throw new Error(`Not a gate log's name: ${name}`)
  return file
}

/** the newest log of a task, by name, from the gates folder — the run the caller did not know about */
export function findGateLog(dir: string, task: string): { name: string; pre: boolean; start: number } | undefined {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return undefined
  }
  const mine = names
    .flatMap((name) => {
      const entry = parseGateLogName(name)
      return entry && entry.task === task ? [{ name, ...entry }] : []
    })
    .sort((a, b) => b.start - a.start || (a.name < b.name ? 1 : -1))
  const newest = mine[0]
  return newest ? { name: newest.name, pre: newest.pre, start: newest.start } : undefined
}

/** the stripped lines of one file, kept per (mtime, size): a poll of an unchanged log is a stat, not a re-read */
const body = new Map<string, { mtime: number; size: number; stripped: string[]; total: number; bytes: number }>()
let bodyBytes = 0

/** for tests: what the cache holds — its entries, its byte accounting and the real bytes of its entries — so a test
 *  can assert both are bounded and agree */
export function cacheSize(): { entries: number; accounted: number; byEntries: number } {
  let byEntries = 0
  for (const entry of body.values()) byEntries += entry.bytes
  return { entries: body.size, accounted: bodyBytes, byEntries }
}

function bodySize(file: string): number {
  const hit = body.get(file)
  return hit ? hit.bytes : 0
}

/** the file's stripped lines and their total, kept per change — the byte bound keeps a many-MB log from growing memory */
function bodyOf(file: string): { stripped: string[]; total: number } | null {
  let st: ReturnType<typeof statSync>
  try {
    st = statSync(file)
  } catch {
    // coverage-exempt: the existsSync and realpathSync guards above already refused this call; this catch is the race between them
    return null
  }
  const hit = body.get(file)
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return { stripped: hit.stripped, total: hit.total }
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  // the old entry served by this same file is replaced: its bytes go back out of the total
  if (hit) {
    bodyBytes -= hit.bytes
    body.delete(file)
  }
  const stripped = stripAnsi(raw).split('\n')
  // a trailing newline leaves an empty last element: it is not a line
  const lines = stripped.at(-1) === '' ? stripped.slice(0, -1) : stripped
  const total = lines.length
  let bytes = 0
  for (const l of lines) bytes += Buffer.byteLength(l, 'utf8') + 1
  // a file larger than the cache bound is read and returned, but kept out of the cache
  if (bytes <= GATE_CACHE_MAX) {
    while (bodyBytes + bytes > GATE_CACHE_MAX && body.size > 0) {
      const oldest = body.keys().next().value as string
      bodyBytes -= bodySize(oldest)
      body.delete(oldest)
    }
    if (bodyBytes + bytes <= GATE_CACHE_MAX) {
      body.set(file, { mtime: st.mtimeMs, size: st.size, stripped: lines, total, bytes })
      bodyBytes += bytes
    }
  }
  return { stripped: lines, total }
}

/**
 * One window of a gate log, plain text, cut to at most `GATE_LINES` lines and `GATE_BYTES` bytes. `from` (a line index)
 * puts the window at that line; without it, the window is the last `GATE_LINES` (the tail). `live` and `kind` come from
 * the run that wrote the file, so the screen knows whether to follow; a missing or gone file is reported as gone, not
 * as empty.
 */
export function readGateLog(dir: string, name: string, opts: { from?: number; live?: boolean; kind?: 'gate' | 'preflight'; at?: number } = {}): GateLogView {
  const live = opts.live ?? false
  const kind = opts.kind
  const at = opts.at
  const gone = (): GateLogView => ({ log: null, live, ...(kind ? { kind } : {}), ...(at ? { at } : {}), total: 0, from: 0, lines: [] })
  if (!existsSync(dir)) return gone()
  // a bare file name for a log inside the gates folder: a refusal propagates to the caller, never a swallow
  const file = resolveGateLogName(dir, name)
  if (!file) return gone()
  const fileBody = bodyOf(file)
  if (fileBody === null) return gone()
  const lines = fileBody.stripped
  const total = fileBody.total
  const from = opts.from === undefined ? Math.max(0, total - GATE_TAIL) : Math.max(0, Math.min(opts.from, total))
  const window = lines.slice(from, from + GATE_LINES)
  // a byte cap on the window, whole lines only (a single line is never cut)
  let kept = window
  let keptFrom = from
  let bytes = Buffer.byteLength(kept.join('\n'), 'utf8')
  while (kept.length > 1 && bytes > GATE_BYTES) {
    kept = kept.slice(1)
    keptFrom++
    bytes = Buffer.byteLength(kept.join('\n'), 'utf8')
  }
  return { log: name, live, ...(kind ? { kind } : {}), ...(at ? { at } : {}), total, from: keptFrom, lines: kept }
}
