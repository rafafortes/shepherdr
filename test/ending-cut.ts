// A CLI's own cut as chats.ts cutOff gives it to retry.ts: the error event its reader reads from a recorded or hand-made
// ending (test/samples/endings), a new id for each cut. The reader is passed in, so a test file imports it after it set
// its own SHEPHERDR_HOME (a static import here would run before that).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Cut } from '../server/live/retry.ts'

type Reader = { parse(lines: { text: string; offset: number }[], file: string): { kind: string; id?: string; at?: number; text?: string; code?: string; status?: number; retryAfterMs?: number }[] }

/** `cutOf(sample, n, more)`: the n-th cut of that ending (`more` is added to its text, e.g. a stated wait) */
export const cutter =
  (readerFor: (cli: string) => Reader | undefined) =>
  (sample: string, n: number, more = ''): Cut => {
    const lines = readFileSync(join(import.meta.dir, 'samples', 'endings', `${sample}.jsonl`), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((text, i) => ({ text, offset: i * 1000 }))
    const e = readerFor(sample.split('-')[0] as string)
      ?.parse(lines, `/logs/${sample}.jsonl`)
      .find((x) => x.kind === 'error')
    if (!e) throw new Error(`${sample}: no error read`)
    return { id: `${e.id}#${n}`, at: e.at as number, text: `${e.text}${more}`, code: e.code, status: e.status, ...(e.retryAfterMs ? { retryAfterMs: e.retryAfterMs } : {}) }
  }
