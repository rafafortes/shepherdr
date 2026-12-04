// The log of the run going on for a task's merge, as the engine hands it to the app (engine.liveGate): a gate run is
// its file, a rider rides the head's run, a pre-flight's run is its file, and a run whose exit is there is over.
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { killGroup } from '../server/procs.ts'
import { repo, started, world, until } from './engine-world.ts'
import { tmp } from './tmp.ts'

setDefaultTimeout(60_000)

/** a waiting gate command that ends by itself when its `go` file appears (or the test kills it) */
const waitFor = (go: string, dir: string, after = 'echo ok') =>
  `i=0; while [ ! -f ${go} ] && [ -d ${dir} ] && kill -0 ${process.pid} 2>/dev/null && [ $i -lt 1200 ]; do sleep 0.05; i=$((i+1)); done; ${after}`

/** every gate this file starts, so a failing test cannot leave one behind */
const gatesStarted: number[] = []
async function gate(cmd: string, wt: string, env: Record<string, string>, id: string, at: { head: string; tip: string }) {
  const { startGate } = await import('../server/live/engine/engine.ts')
  const gates = join(process.env.SHEPHERDR_HOME ?? '', 'gates')
  const run = startGate(cmd, wt, env, gates, id, at)
  gatesStarted.push(run.pid)
  return run
}
afterEach(() => {
  for (const pid of gatesStarted.splice(0)) killGroup(pid)
})

describe('the live log of a task’s merge', () => {
  test('a gate going on is its file; a rider rides the head’s run; an exit file counts as over', async () => {
    const w = world()
    const dir = repo()
    const s = await started(w, dir, 'log-live')
    const goDir = tmp('log-live-go')
    const go = join(goDir, 'go')
    const wt = s.t.worktree
    if (!wt) throw new Error('The task has no worktree.')
    const run = await gate(waitFor(go, goDir, 'echo ok'), wt, { SHEPHERDR_TASK: s.t.id, SHEPHERDR_BASE: 'main' }, s.t.id, { head: 'head', tip: 'tip' })
    s.t.gateRun = run
    // the run going, and the log the app streams
    expect(w.engine.liveGate(s.t)).toEqual({ kind: 'gate', log: run.log, at: run.at })
    // a rider of the same train has no run of its own: it rides the head's, the same log
    const other = w.engine.add({ project: s.p.name, title: 'Task 2', desc: 'Add 2.txt.', by: 'test' })
    await until(() => w.started.some((x) => x.key === `${other.id}/Agent`))
    other.landing = { step: 'queue', at: Date.now(), train: s.t.id }
    expect(w.engine.liveGate(other)).toEqual({ kind: 'gate', log: run.log, at: run.at })
    // a run whose exit is there is over: nothing is going
    writeFileSync(run.exit, '0\n')
    expect(w.engine.liveGate(s.t)).toBeUndefined()
  })

  test('a pre-flight going is its file, and a task with nothing going has no log', async () => {
    const w = world()
    const dir = repo()
    const s = await started(w, dir, 'log-pre')
    const gates = join(process.env.SHEPHERDR_HOME ?? '', 'gates')
    mkdirSync(gates, { recursive: true })
    const log = join(gates, 'preflight.log')
    writeFileSync(log, 'lint: 2 problems\n')
    const run = { pid: 1, exit: join(gates, 'nope.exit'), log, at: Date.now(), head: 'h', tip: 't', task: s.t.id, kind: 'preflight' as const }
    // the pre-flight's runs are keyed by the task that asked for them, not kept on the task itself
    ;(w.engine as unknown as { preRuns: Map<string, Set<typeof run>> }).preRuns.set(s.t.id, new Set([run]))
    expect(w.engine.liveGate(s.t)).toEqual({ kind: 'preflight', log, at: run.at })
    // a finished run and a task with nothing going are both nothing
    rmSync(run.log)
    ;(w.engine as unknown as { preRuns: Map<string, Set<typeof run>> }).preRuns.delete(s.t.id)
    expect(w.engine.liveGate(s.t)).toBeUndefined()
  })
})
