// Picks the reader for a CLI, and tails a log file: each read() returns the events of the lines written since the
// last one.
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { accountIds, isClaude } from '../cli-accounts.ts'
import { mirrorConversation } from '../agy.ts'
import { swallow } from '../debug.ts'
import { mirrorSession } from '../opencode.ts'
import { AgyReader } from './agy.ts'
import { ClaudeReader } from './claude.ts'
import { CodexReader } from './codex.ts'
import { OpencodeReader } from './opencode.ts'
import { PiReader } from './pi.ts'
import { LOG_FINDERS } from './find.ts'
import type { LogEvent, Reader } from './types.ts'

export { AgyReader, ClaudeReader, CodexReader, OpencodeReader, PiReader }

const READERS: Record<string, () => Reader> = {
  claude: () => new ClaudeReader(),
  codex: () => new CodexReader(),
  pi: () => new PiReader(),
  opencode: () => new OpencodeReader(),
  agy: () => new AgyReader(),
}

/** Kinds with both runtime log discovery and a transcript reader. */
export const CHAT_KINDS = Object.keys(READERS).filter((kind) => !!LOG_FINDERS[kind])

/** All chat-capable CLI kinds, including any configured Claude accounts. */
export function chatKinds(): string[] {
  return [...CHAT_KINDS, ...accountIds()]
}

export function chatProblem(kind: string): string | undefined {
  const kinds = chatKinds()
  if (!kinds.includes(kind)) return `${kind} does not support Shepherdr chat: no chat log reader is available. Choose ${kinds.join(', ')}. Headless review support is separate.`
}

/** a fresh reader for herdr's agent kind (readers remember open questions and split replies per file) */
export function readerFor(cli: string): Reader | undefined {
  const kind = cli.toLowerCase()
  const key = kind === 'claude-code' || kind === 'claudecode' ? 'claude' : kind
  if (Object.hasOwn(READERS, key)) return READERS[key]()
  if (isClaude(key)) return new ClaudeReader(false, key)
  return undefined
}

// read big files a piece at a time; Claude Code logs reach tens of MB
const CHUNK = 4 << 20

export class LogTail {
  /** byte offset of the first line not read yet */
  private offset = 0
  /** byte offset of what is read so far: from offset on, the start of a line not ended yet, kept in carry */
  private pos = 0
  private carry: Buffer[] = []
  /** the file's inode: a new one means the file was replaced */
  private ino = -1
  /** the last read stopped at its limit, short of the file's end */
  private more = false
  /** how many times the file was read from its start again after it had been read (replaced, or cut shorter) */
  private reread = 0

  constructor(
    readonly file: string,
    readonly reader: Reader,
  ) {}

  /** how much of the file is read so far, in bytes */
  get done(): number {
    return this.pos
  }

  /** more is written than read so far: a read with a limit stopped short */
  get behind(): boolean {
    return this.more
  }

  /** how many times this log was read again from its start: a file replaced or cut shorter under the reader (a store's
   *  mirror written again whole, a log rotated). Everything it said is said again, so a reader of the whole log starts over */
  get restarts(): number {
    return this.reread
  }

  /** events of the complete lines written since the last read, or of about `max` bytes more of the file (a line it
   *  ends in the middle of is kept, and comes whole from a later read); starts over when the file shrank or was
   *  replaced */
  read(max = Infinity): LogEvent[] {
    this.refresh()
    let size: number
    this.more = false
    try {
      const st = statSync(this.file)
      if (st.ino !== this.ino || st.size < this.pos) this.restartAt(st.ino)
      size = st.size
    } catch {
      return []
    }
    if (size <= this.pos) return []

    const out: LogEvent[] = []
    let fd: number
    try {
      fd = openSync(this.file, 'r')
    } catch {
      return []
    }
    try {
      const began = this.pos
      while (this.pos < size && this.pos - began < max) {
        const buf = Buffer.alloc(Math.min(CHUNK, Math.max(max, 64 << 10), size - this.pos))
        const got = readSync(fd, buf, 0, buf.length, this.pos)
        if (got <= 0) break
        this.pos += got
        const chunk = buf.subarray(0, got)
        // a long line goes on: joined once it ends
        if (chunk.indexOf(10) === -1) {
          this.carry.push(chunk)
          continue
        }
        const data = this.carry.length ? Buffer.concat([...this.carry, chunk]) : chunk
        const start = this.offset
        const lines: { text: string; offset: number }[] = []
        let from = 0
        for (let nl = data.indexOf(10); nl !== -1; nl = data.indexOf(10, from)) {
          let text = data.toString('utf8', from, nl)
          if (text.endsWith('\r')) text = text.slice(0, -1)
          if (text.trim()) lines.push({ text, offset: start + from })
          from = nl + 1
        }
        this.carry = from < data.length ? [Buffer.from(data.subarray(from))] : []
        this.offset = start + from
        if (lines.length) out.push(...this.reader.parse(lines, this.file))
      }
      this.more = this.pos < size
    } finally {
      closeSync(fd)
    }
    return out
  }

  /** rewind to the start of the file: the next read() reads every line again. An evicted chat's events rebuild from
   *  its logs this way; the file's identity stays, so this is not a log replaced under the reader */
  restart() {
    this.offset = 0
    this.pos = 0
    this.carry = []
    this.more = false
    this.reader.reset?.(this.file)
  }

  /** where the next read goes on from: the file's inode and the byte offset of its first line not read yet (what the
   *  usage ledger keeps, so a restart reads on from there and never counts a call twice) */
  get position(): { ino: number; offset: number } {
    return { ino: this.ino, offset: this.offset }
  }

  /** starts reading at a position kept from an earlier run: the lines before it were read already */
  seek(p: { ino: number; offset: number }) {
    this.ino = p.ino
    this.offset = this.pos = p.offset
    this.carry = []
  }

  /** every event in the file, from the start (later read() calls go on from the end) */
  readAll(): LogEvent[] {
    this.ino = -1
    return this.read()
  }

  /** OpenCode's and agy's logs are copies of their conversations (opencode.ts mirrorSession, agy.ts mirrorConversation):
   *  copied again before each read, so the steps written since are read too. A failure never breaks the read */
  private refresh() {
    const id = basename(this.file, '.jsonl')
    try {
      if (this.reader.cli === 'opencode') mirrorSession(id, this.file)
      else if (this.reader.cli === 'agy') mirrorConversation(id, this.file)
    } catch (e) {
      swallow(`${this.reader.cli} log refresh`, e, this.reader.cli, this.file)
    }
  }

  private restartAt(ino: number) {
    // the first read is the log's start, not a reading again
    if (this.ino !== -1) this.reread++
    this.offset = 0
    this.pos = 0
    this.carry = []
    this.ino = ino
    this.reader.reset?.(this.file)
  }
}
