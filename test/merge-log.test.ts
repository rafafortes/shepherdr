// The merge log, for its task's side panel: one window of the file the gate wrote, in plain text — a tail that
// follows, a from-window for the lines above it, a missing or rotated file said to be gone, and anything outside
// the gates folder refused. The endpoint is the same contract, through a route.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startApp } from '../server/app.ts'
import { gateName } from '../server/live/engine/gate-log.ts'
import { cacheSize, findGateLog, GATE_BYTES, GATE_CACHE_MAX, GATE_LINES, GATE_TAIL, readGateLog, stripAnsi } from '../server/live/gate-log-view.ts'
import { Emitter, type Source, type SourceEvents } from '../server/source.ts'
import { tmp } from './tmp.ts'

/** a log of a run of `space`'s space that started at `start`, with `text` in it: its name, as startGate names one */
const logOf = (dir: string, space: string, task: string, start: number, text: string, kind?: 'preflight') => {
  const name = `${gateName(space, task, start, start.toString(16).padStart(8, '0').slice(-8), kind)}.log`
  writeFileSync(join(dir, name), text)
  return name
}

describe('the gate log reader', () => {
  test('the tail is the last lines of the log, in plain text', () => {
    const dir = tmp('merge-log-reader')
    const name = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, Array.from({ length: 150 }, (_, i) => `line ${i + 1}`).join('\n'))
    const v = readGateLog(dir, name)
    expect(v.log).toBe(name)
    expect(v.total).toBe(150)
    expect(v.from).toBe(50)
    expect(v.lines).toHaveLength(GATE_TAIL)
    expect(v.lines[0]).toBe('line 51')
    expect(v.lines.at(-1)).toBe('line 150')
  })

  test('a from-window puts the lines at that index, and may be shorter than the tail near the end', () => {
    const dir = tmp('merge-log-from')
    const name = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, Array.from({ length: 150 }, (_, i) => `line ${i + 1}`).join('\n'))
    const v = readGateLog(dir, name, { from: 20 })
    expect(v.from).toBe(20)
    expect(v.lines[0]).toBe('line 21')
    expect(v.lines).toHaveLength(GATE_LINES)
    expect(v.total).toBe(150)
    // past the end: nothing, not an error
    const at = readGateLog(dir, name, { from: 300 })
    expect(at.from).toBe(150)
    expect(at.lines).toEqual([])
  })

  test('a window over the byte cap is cut at whole lines, from the front', () => {
    const dir = tmp('merge-log-cap')
    const name = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, Array.from({ length: 100 }, () => 'x'.repeat(800)).join('\n'))
    const v = readGateLog(dir, name)
    expect(v.lines.length).toBeLessThan(100)
    expect(v.lines.join('\n').length).toBeLessThanOrEqual(GATE_BYTES)
    // it was cut from the front, so what remains is still the tail
    expect(v.lines.at(-1)).toBe('x'.repeat(800))
    // and one line alone is never cut
    const one = logOf(dir, 'lyvora-app', 'GTM-19', 1_700_000_000_001, 'y'.repeat(GATE_BYTES * 2))
    const big = readGateLog(dir, one)
    expect(big.lines).toEqual(['y'.repeat(GATE_BYTES * 2)])
  })

  test('a trailing newline is not a line', () => {
    const dir = tmp('merge-log-trail')
    const name = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, 'one\ntwo\n')
    expect(readGateLog(dir, name).total).toBe(2)
    expect(readGateLog(dir, name).lines).toEqual(['one', 'two'])
  })

  test('an empty log is empty, not gone', () => {
    const dir = tmp('merge-log-empty')
    const name = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, '')
    const v = readGateLog(dir, name)
    expect(v.log).toBe(name)
    expect(v.total).toBe(0)
    expect(v.lines).toEqual([])
  })

  test('a missing file is gone, never an error the caller cannot show', () => {
    const dir = tmp('merge-log-missing')
    const name = `${gateName('lyvora-app', 'GTM-18', 1_700_000_000_000, 'ab12cd34')}.log`
    const v = readGateLog(dir, name)
    expect(v.log).toBeNull()
    expect(v.total).toBe(0)
    expect(v.lines).toEqual([])
  })

  test('ANSI codes and the control characters are gone from the lines', () => {
    expect(stripAnsi('a\x1b[31mb\x1b[0m\x1b[1mc\x1b(B\r\n\t')).toBe('abc\n\t')
  })

  test('anything outside the gates folder is refused: a path, a symlink, or a name this code never writes', () => {
    const dir = tmp('merge-log-refuse')
    const name = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, 'one\n')
    expect(() => readGateLog(dir, '../secret.log')).toThrow(/Not a gate log's name/)
    expect(() => readGateLog(dir, 'a/b.log')).toThrow(/Not a gate log's name/)
    expect(() => readGateLog(dir, 'not-a-log')).toThrow(/Not a gate log's name/)
    expect(() => readGateLog(dir, '..\\win.log')).toThrow(/Not a gate log's name/)
    const outside = tmp('merge-log-outside')
    writeFileSync(join(outside, 'secret.log'), 'secret\n')
    const link = join(dir, 'lyvora-app.GTM-19-1700000000000-ab12cd34.log')
    symlinkSync(join(outside, 'secret.log'), link)
    expect(() => readGateLog(dir, 'lyvora-app.GTM-19-1700000000000-ab12cd34.log')).toThrow(/Not a gate log's name/)
    expect(() => readGateLog(dir, 'unrelated-file.log')).toThrow(/Not a gate log's name/)
    expect(name).toMatch(/^lyvora-app\.GTM-18-/)
  })

  test('a missing gates folder finds nothing, not an error', () => {
    expect(findGateLog(join(tmp('merge-log-find-missing'), 'no-such-folder'), 'GTM-18')).toBeUndefined()
  })

  test('a log that is a directory reads as gone, never an error', () => {
    const dir = tmp('merge-log-directory-file')
    const name = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, '')
    rmSync(join(dir, name))
    mkdirSync(join(dir, name))
    expect(readGateLog(dir, name).log).toBeNull()
  })

  test('a file a rotated-away run left is found by task, newest first', () => {
    const dir = tmp('merge-log-find')
    const older = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, 'old\n')
    const newer = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_100, 'new\n')
    logOf(dir, 'lyvora-app', 'GTM-19', 1_700_000_000_050, 'someone else\n')
    const found = findGateLog(dir, 'GTM-18')
    expect(found?.name).toBe(newer)
    expect(found?.pre).toBe(false)
    rmSync(join(dir, newer))
    // the same task's other log is the one that shows, not an empty window
    expect(findGateLog(dir, 'GTM-18')?.name).toBe(older)
  })
})

/* -------------- the endpoint ---------- */

const logsDir = tmp('merge-log-route')
const fixture = logOf(logsDir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, Array.from({ length: 120 }, (_, i) => `line ${i + 1}`).join('\n'))

class Stub extends Emitter<SourceEvents> {
  kind = 'demo' as const
  snapshot() {
    return { name: 'x', host: 'h', places: [], tasks: [], automations: {}, artifacts: [], asks: {}, settings: [], user: 'u' }
  }
  chat() {
    return undefined
  }
  async gateLog(ask: { task: string; from?: number } | { log: string; from?: number }) {
    const from = ask.from
    if ('log' in ask) return readGateLog(logsDir, ask.log, { from, live: false, kind: 'gate' })
    const name = findGateLog(logsDir, ask.task)
    if (!name) return { log: null, live: false, total: 0, from: 0, lines: [] }
    return readGateLog(logsDir, name.name, { from, live: false, kind: name.pre ? 'preflight' : 'gate' })
  }
}

const server = startApp({ source: new Stub() as unknown as Source, dist: '/nonexistent', port: 0 })
afterAll(() => server.stop(true))
const base = `http://127.0.0.1:${server.port}`

describe('the merge log endpoint', () => {
  test('a task asks for its log: the tail at once, and a from window for the lines above it', async () => {
    const r = await fetch(`${base}/api/merge-log?task=GTM-18`, { headers: { 'sec-fetch-site': 'same-origin' } })
    expect(r.status).toBe(200)
    const b = (await r.json()) as { log: string; total: number; from: number; lines: string[] }
    expect(b.log).toBe(fixture)
    expect(b.total).toBe(120)
    expect(b.from).toBe(20)
    expect(b.lines).toHaveLength(GATE_TAIL)
    const above = await fetch(`${base}/api/merge-log?task=GTM-18&from=0`)
    const a = (await above.json()) as { from: number; lines: string[] }
    expect(a.from).toBe(0)
    expect(a.lines).toHaveLength(GATE_LINES)
    expect(a.lines[0]).toBe('line 1')
  })

  test('another website gets nothing, and the log is a task or a log, never both', async () => {
    expect((await fetch(`${base}/api/merge-log?task=GTM-18`, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await fetch(`${base}/api/merge-log?task=GTM-18`, { headers: { origin: 'https://evil.example' } })).status).toBe(403)
    expect((await fetch(`${base}/api/merge-log?task=GTM-18&log=whatever`)).status).toBe(400)
    expect((await fetch(`${base}/api/merge-log`)).status).toBe(400)
  })

  test('a path outside the gates folder is refused, by name and by path', async () => {
    const bad = await fetch(`${base}/api/merge-log?log=${encodeURIComponent('../secret.log')}`)
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { error: string }).error).toContain('Not a gate log')
    const notAName = await fetch(`${base}/api/merge-log?log=notes.txt`)
    expect(notAName.status).toBe(400)
  })

  test('a missing log is said to be missing, never a crash, over the wire', async () => {
    const r = await fetch(`${base}/api/merge-log?task=GTM-99`)
    const b = (await r.json()) as { log: string | null; total: number; lines: string[] }
    expect(b.log).toBeNull()
    expect(b.total).toBe(0)
    expect(b.lines).toEqual([])
  })

  test('a from that is not a line index is refused', async () => {
    expect((await fetch(`${base}/api/merge-log?task=GTM-18&from=-1`)).status).toBe(400)
    expect((await fetch(`${base}/api/merge-log?task=GTM-18&from=abc`)).status).toBe(400)
  })
})

describe('the processed-line cache', () => {
  test('a growing file is still cached, and its window keeps up', () => {
    const dir = tmp('merge-log-cache-growing')
    // a log of roughly 120 KB: forty changes must not grow the total past the bound even when the leak is in
    const line = (n: number) => `line ${n} ${'x'.repeat(110)}`
    const name = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, Array.from({ length: 1000 }, (_, i) => line(i + 1)).join('\n'))
    for (let i = 0; i < 40; i++) {
      const v = readGateLog(dir, name)
      expect(v.lines.at(-1)).toContain(`line ${1000 + i} `)
      writeFileSync(join(dir, name), Array.from({ length: 1001 + i }, (_, j) => line(j + 1)).join('\n'))
    }
    // forty changes of a 100-line log must not have grown the accounting past the bound, and the accounting
    // must count the real bytes held (a leaked counter says the cache is fuller than it is)
    const size = cacheSize()
    expect(size.accounted).toBeLessThanOrEqual(GATE_CACHE_MAX)
    expect(size.accounted).toBe(size.byEntries)
  })

  test('a file larger than the bound is read and returned, but kept out of the cache', () => {
    const dir = tmp('merge-log-cache-large')
    const name = logOf(dir, 'lyvora-app', 'GTM-18', 1_700_000_000_000, '')
    const before = cacheSize()
    writeFileSync(join(dir, name), `${'\u00e0'.repeat(Math.floor(GATE_CACHE_MAX * 1.2))}\ntail\n`)
    const v = readGateLog(dir, name)
    expect(v.total).toBeGreaterThan(1)
    expect(cacheSize().accounted).toBeLessThanOrEqual(before.accounted)
  })

  test('the eviction loop keeps the bound, evicting the oldest files', () => {
    const dir = tmp('merge-log-cache-eviction')
    for (let i = 0; i < 3; i++) {
      const name = logOf(dir, 'lyvora-app', `GTM-${20 + i}`, 1_700_000_000_000 + i, `${'x'.repeat(Math.floor(GATE_CACHE_MAX / 2.5))}\n`)
      readGateLog(dir, name)
    }
    const size = cacheSize()
    expect(size.accounted).toBeLessThanOrEqual(GATE_CACHE_MAX)
    expect(size.accounted).toBe(size.byEntries)
  })
})
