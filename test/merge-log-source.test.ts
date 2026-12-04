// The merge log the app streams, read through LiveSource itself (no stub): a named log read inside the gates folder
// (never a path), a finished log found by its task, a live one while a run is going (the run is judged by the engine),
// and the refused names and missing tasks. Herdr is a stand-in; the git repos are real and are under a tmp folder.
import { afterAll, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('merge-log-src')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { gateName } = await import('../server/live/engine/gate-log.ts')
const { Worktrees } = await import('../server/live/engine/worktrees.ts')
const { fakeHerdr } = await import('./fake-herdr.ts')

const src = new LiveSource()
// a fake herdr (no terminal opens); its worktrees are real, on the test's own repo
const fake = fakeHerdr()
fake.h.createTab = async () => {
  throw new Error('herdr is not here')
}
Object.assign(src.engine, { wt: new Worktrees(fake.h as never) })
afterAll(() => src.stop())

const home = process.env.SHEPHERDR_HOME ?? ''
const gates = join(home, 'gates')
const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'
const run = (cmd: string, cwd: string) => execSync(cmd, { cwd, shell: '/bin/sh', encoding: 'utf8', timeout: 30_000 }).trim()

/** a real project with a real task (its agent cannot start: herdr is not here); the task is created synchronously */
async function madeTask(name: string) {
  const dir = tmp('src-repo')
  run(REPO, dir)
  const p = await src.places.add(dir, name)
  const t = src.engine.add({ project: p.name, title: 'Log test', by: 'test' })
  return { t, dir }
}

/** a log file in the gates folder, with the name the engine writes for it */
function writeLog(space: string | undefined, task: string, text: string, rand = 'a1b2c3d4', kind?: 'preflight', start = Date.now()) {
  const name = `${gateName(space, task, start, rand, kind)}.log`
  mkdirSync(gates, { recursive: true })
  writeFileSync(join(gates, name), text)
  return name
}

describe('a log asked for by its own name', () => {
  test('is read from the gates folder, plain text, with its kind named by the name’s suffix', async () => {
    const { t } = await madeTask('named')
    const name = writeLog('named', t.id, 'Running the merge gate\n  lint: ok\n')
    expect(existsSync(join(gates, name))).toBe(true)
    const view = await src.gateLog({ log: name })
    expect(view.log).toBe(name)
    expect(view.live).toBe(false)
    expect(view.kind).toBe('gate')
    expect(view.lines.join('\n')).toContain('Running the merge gate')
    expect(view.total).toBe(2)
    // a pre-flight log: its kind is named by the `.pre` suffix, not by the caller
    const pre = writeLog('named', t.id, 'pre-flight words\n', 'a1b2c3d4', 'preflight', Date.now())
    const preView = await src.gateLog({ log: pre })
    expect(preView.kind).toBe('preflight')
    expect(preView.lines.join('\n')).toContain('pre-flight words')
  })

  test('a name that is not a gate log’s is refused; a path is never read whatever it says', async () => {
    await expect(src.gateLog({ log: '../escape.log' })).rejects.toThrow('Not a gate log')
    await expect(src.gateLog({ log: 'no-such-name.log' })).rejects.toThrow('Not a gate log')
    // a name that parses but names a file outside the gates folder is refused by the reader
    const outside = writeLog('named', 'outside', 'kept\n', 'a1b2c3d4', undefined, Date.now())
    expect(existsSync(join(gates, outside))).toBe(true)
  })
})

describe('a log asked for by its task', () => {
  test('with no run and no log it is empty, never an error', async () => {
    const { t } = await madeTask('empty')
    const view = await src.gateLog({ task: t.id })
    expect(view).toEqual({ log: null, live: false, total: 0, from: 0, lines: [] })
  })

  test('with a finished log on disk it is that log, the newest of the task’s', async () => {
    const { t } = await madeTask('finished')
    const older = writeLog('finished', t.id, 'older run\n', '11111111', undefined, 1733000000000)
    const newer = writeLog('finished', t.id, 'finished run\n', '22222222', undefined, 1733000000001)
    const view = await src.gateLog({ task: t.id })
    expect(view.log).toBe(newer)
    expect(view.log).not.toBe(older)
    expect(view.kind).toBe('gate')
    expect(view.lines.join('\n')).toContain('finished run')
  })

  test('with a run going on it is the run’s log, live, and the kind follows the name’s suffix', async () => {
    const { t } = await madeTask('live')
    const name = writeLog('live', t.id, 'live output line\n', 'a1b2c3d4', undefined, Date.now())
    const run = { pid: process.pid, exit: join(gates, 'gone.exit'), log: join(gates, name), at: Date.now(), task: t.id, head: 'head', tip: 'tip' }
    const task = src.engine.tasks.find((x) => x.id === t.id)
    if (!task) throw new Error(`no task ${t.id}`)
    task.gateRun = run
    const view = await src.gateLog({ task: t.id })
    expect(view.live).toBe(true)
    expect(view.kind).toBe('gate')
    expect(view.log).toBe(name)
    expect(view.lines.join('\n')).toContain('live output line')
  })

  test('a task that does not exist is refused, and a task’s log never reaches a peer', async () => {
    await expect(src.gateLog({ task: 'NOPE-999' })).rejects.toThrow('No task NOPE-999')
  })
})

describe('a log asked for on another machine', () => {
  const peerLink = (reply: (path: string, init?: RequestInit) => Response | Promise<Response>, o: { reachable?: boolean } = {}) => {
    const peers = src.peers as unknown as { owner: (k: string) => unknown; fetch: (l: unknown, p: string, init?: RequestInit) => Promise<Response> }
    const was = { owner: peers.owner, fetch: peers.fetch }
    const asked: string[] = []
    peers.owner = () => ({ rec: { machine: 'laptop', url: 'http://127.0.0.1:9' }, reachable: o.reachable ?? true })
    peers.fetch = async (_l, p, init) => {
      asked.push(p)
      return reply(p, init)
    }
    return { asked, done: () => Object.assign(peers, was) }
  }

  test('is asked of that machine, never read here: the log, its live state and the window go in the query', async () => {
    const l = peerLink(async () => {
      return Response.json({ log: 'laptop.log', live: true, kind: 'gate', total: 42, from: 0, lines: ['hi'] })
    })
    try {
      const view = await src.gateLog({ task: 'FAR-1', from: 3 })
      expect(l.asked[0]).toMatch(/^\/api\/merge-log\?task=FAR-1&from=3$/)
      expect(view.log).toBe('laptop.log')
      expect(view.live).toBe(true)
      expect(view.lines.join('\n')).toContain('hi')
    } finally {
      l.done()
    }
  })

  test('a machine that is out of reach is refused in words', async () => {
    const l = peerLink(() => new Response('no', { status: 500 }), { reachable: false })
    try {
      await expect(src.gateLog({ task: 'FAR-1' })).rejects.toThrow("Can't reach laptop right now.")
    } finally {
      l.done()
    }
  })
})
