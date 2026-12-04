// The demo's gate logs, for the Merge log panel: GTM-18's is the one it shows live (a run going on, its tail growing),
// GTM-12's its finished run, kept after it ended. Plain text, no colour codes, never a whole file.
import type { GateLogAsk, GateLogView } from '../../shared/types.ts'

const NAME = (id: string) => `gtm.${id}-1733000000000-a1b2c3d4.log`

/** the stages of a run, as the log prints them as they go on */
const STAGES = [
  'Running the merge gate (bun run check:local)',
  '',
  '  typecheck ......... ok (3.2s)',
  '  lint .............. ok (1.4s)',
  '  format ............ ok (0.5s)',
  '  language .......... ok (0.4s)',
  '  docs .............. ok (0.6s)',
  '  version ........... ok (0.2s)',
  '  secrets ........... ok (0.8s)',
  '  dependency audit .. ok (2.0s)',
  '  dependencies ...... ok (0.9s)',
]

/** the run's words, as it prints them: a file per line (abridged, for the demo) */
const LINES = Array.from({ length: 96 }, (_, i) => `  test/layout-${String(i + 1).padStart(2, '0')}.test.ts .......... pass (${(120 + ((i * 37) % 1800)) / 10}ms)`)

const FINISHED = [
  ...STAGES,
  ...LINES,
  `  tests 4192 ........ 4187 pass · 5 new (47.5s)`,
  '  coverage .......... no fall (12.2s)',
  '  build ............. ok (9.7s)',
  '  dist budget ....... ok (2.1s)',
  '',
  '✓ merge gate passed',
]

const boot = Date.now()

/** the demo's gate log, for its task: a live one for GTM-18 (the run going, growing), a finished one for GTM-12 */
export function demoGateLog(ask: GateLogAsk): GateLogView {
  const from = ask.from
  const task = 'log' in ask ? '' : ask.task
  if ('log' in ask || (task !== 'GTM-18' && task !== 'GTM-12')) return { log: null, live: false, total: 0, from: 0, lines: [] }
  const total = task === 'GTM-12' ? FINISHED.length : STAGES.length + LINES.length + 1
  const fromN = from === undefined ? Math.max(0, total - 100) : Math.max(0, Math.min(from, total))
  if (task === 'GTM-12') {
    return {
      log: NAME('GTM-12'),
      live: false,
      kind: 'gate',
      at: Date.now() - 3 * 60_000,
      total,
      from: fromN,
      lines: FINISHED.slice(fromN, fromN + 100),
    }
  }
  // GTM-18, live: the stages, the running tests, the tests line growing
  const elapsed = Date.now() - boot
  const passed = Math.min(4192, 3800 + Math.floor(elapsed / 900))
  const tests = `  tests 4192 ........ ${passed}/4192 (${(38 + Math.floor(elapsed / 1000)).toFixed(1)}s)`
  const lines = [...STAGES, ...LINES, tests]
  return {
    log: NAME('GTM-18'),
    live: true,
    kind: 'gate',
    at: Date.now() - 4 * 60_000,
    total,
    from: fromN,
    lines: lines.slice(fromN, fromN + 100),
  }
}
