// What says that a model is not on its CLI's list of available models, outside the engine's choice: the Models summary's
// warnings for every slot (and role) that names one and for agents still running on one, the restart sheet's room for a
// model, and the Limits page's group of tasks held because every model is blocked.
import { afterEach, describe, expect, test } from 'bun:test'
import { limitsView } from '../server/live/limits-view.ts'
import { modelsSummary, type SummaryInput } from '../server/live/models-summary.ts'
import { type CliModels, scopePatterns, setModels, setScope, SCOPED_CLIS, excludedKey } from '../server/live/models.ts'
import { placeId } from '../server/live/places.ts'
import { roomOf } from '../server/live/rooms.ts'
import { Settings } from '../server/live/settings.ts'
import { UsageLedger } from '../server/live/usage-ledger.ts'
import { tmp } from './tmp.ts'
// pi's own settings (enabledModels) are read from a folder of this file's own, never the host's
process.env.PI_CODING_AGENT_DIR = tmp('unavailable-words-pi-home')

const NOW = Date.now()
const HOST = 'box'
const SPACES = [
  { key: '~', name: 'home' },
  { key: 'app', name: 'lyvora-app' },
]
const m = (id: string, label: string) => ({ id, label, efforts: [] as string[] })
const CLAUDE: CliModels = { models: [m('claude-opus-5-5', 'Opus 5.5'), m('claude-haiku-5-5', 'Haiku 5.5')], efforts: [], default: 'claude-opus-5-5' }
const HAIKU = 'claude/claude-haiku-5-5'

afterEach(() => {
  for (const kind of SCOPED_CLIS) {
    setScope(kind, undefined)
    setModels(kind, undefined)
  }
})

function summaryOf(
  seed: Partial<{ everywhere: Record<string, string>; machine: Record<string, string>; spaces: Record<string, Record<string, string>> }>,
  agents: SummaryInput['agents'] = [],
  runs: SummaryInput['runs'] = [],
) {
  const s = new Settings({ everywhere: {}, machine: {}, spaces: {}, ...seed })
  const input: SummaryInput = {
    now: NOW,
    settings: s,
    host: HOST,
    spaces: SPACES,
    rows: [placeId.machine(HOST), placeId.space('app', HOST)],
    usage: new UsageLedger(tmp('unavailable-words'), true),
    agents,
    tasks: [],
    watch: [],
    runs,
  }
  return modelsSummary(input)
}
const ids = (sum: ReturnType<typeof summaryOf>) => sum.warnings.map((w) => w.id)

describe('the Models summary warns about every slot that names a model off the available list', () => {
  test('a slot of a role, a primary or a backup, in each space, gets its own note that opens its cell', () => {
    setModels('claude', CLAUDE)
    setScope('claude', scopePatterns('claude-opus-*'))
    const sum = summaryOf({
      machine: { 'task.agent': 'Claude Code', 'task.fallback': 'Claude Code', 'backup.model': 'claude-haiku-5-5' },
      spaces: { app: { 'task.model': 'claude-haiku-5-5' } },
    })
    const notes = sum.warnings.filter((w) => w.id.startsWith('unavailable:'))
    expect(notes.map((w) => w.id).sort()).toEqual(['unavailable:app:task:0', 'unavailable:app:task:1', 'unavailable:~:task:1'])
    const first = notes.find((w) => w.id === 'unavailable:app:task:0')
    expect(first).toMatchObject({
      level: 'note',
      words: 'Tasks · Primary in lyvora-app names Haiku 5.5, which is not on the available models list: no agent starts on it, and the next one in its chain takes its place.',
      fix: 'Pick another model for it, or make this one available in Models → Available models.',
      go: { row: placeId.space('app', HOST), slot: 'task.0' },
    })
    expect(notes.find((w) => w.id === 'unavailable:~:task:1')?.words).toContain('Tasks · Backup 1 in home names Haiku 5.5')
    // a model the list keeps, or no list at all, warns about nothing
    setScope('claude', undefined)
    expect(ids(summaryOf({ machine: { 'task.model': 'claude-haiku-5-5' } })).filter((id) => id.startsWith('unavailable'))).toEqual([])
  })

  test('a role every model of which is blocked or off the list can never start: a risk, with the first slot to change', () => {
    setModels('claude', CLAUDE)
    setScope('claude', scopePatterns('claude-opus-*'))
    const sum = summaryOf({ machine: { 'task.agent': 'Claude Code', 'task.model': 'claude-haiku-5-5', 'task.fallback': 'off' } })
    const risk = sum.warnings.find((w) => w.id === 'blocked:~:task')
    expect(risk).toMatchObject({
      level: 'risk',
      words: 'Tasks in home can never start: every model is blocked or not on the available models list.',
      go: { slot: 'task.0' },
    })
    // a role whose every model is at 0 keeps the words it had, and its cap cell
    setScope('claude', undefined)
    const capped = summaryOf({ machine: { 'task.agent': 'Claude Code', 'task.model': 'claude-haiku-5-5', 'task.fallback': 'off', 'models.maxAtOnce': `${HAIKU}=0` } })
    expect(capped.warnings.find((w) => w.id === 'blocked:~:task')).toMatchObject({ words: 'Tasks in home can never start: every model is blocked.', go: { row: 'cap', slot: HAIKU } })
    // one that is off the list beside one at 0 is the risk of both: the list's words, no cap cell
    setScope('claude', scopePatterns('claude-opus-*'))
    const mixed = summaryOf({
      machine: { 'task.agent': 'Claude Code', 'task.model': 'claude-haiku-5-5', 'task.fallback': 'Claude Code', 'backup.model': 'claude-opus-5-5', 'models.maxAtOnce': 'claude/claude-opus-5-5=0' },
    })
    expect(mixed.warnings.find((w) => w.id === 'blocked:~:task')).toMatchObject({ level: 'risk', words: 'Tasks in home can never start: every model is blocked or not on the available models list.' })
  })

  test('agents still running on a model that left the list are said to keep running, and nothing new starts on it', () => {
    setModels('claude', CLAUDE)
    setScope('claude', scopePatterns('claude-opus-*'))
    const sum = summaryOf({}, [
      { key: 'T-1/Agent', kind: 'claude', model: 'claude-haiku-5-5', status: 'working' },
      { key: 'T-2/Agent', kind: 'claude', model: 'claude-haiku-5-5', status: 'idle' },
      { key: 'T-3/Agent', kind: 'claude', model: 'claude-haiku-5-5', status: 'gone' },
    ])
    expect(sum.warnings.find((w) => w.id === `unavailable-running:${HAIKU}`)).toMatchObject({
      level: 'note',
      words: 'Haiku 5.5 is not on the available models list, and 2 agents still run on it: they keep running; nothing new starts on it.',
    })
    // at 0 as well, only the cap's note says it
    const both = summaryOf({ machine: { 'models.maxAtOnce': `${HAIKU}=0` } }, [{ key: 'T-1/Agent', kind: 'claude', model: 'claude-haiku-5-5', status: 'working' }], [{ key: HAIKU, space: '~' }])
    expect(ids(both).filter((id) => id.includes(HAIKU))).toEqual([`blocked-running:${HAIKU}`])
  })
})

describe('the restart sheet: a model off the list has no room, and says why', () => {
  const room = (unavailable?: (key: string) => boolean) => roomOf(HAIKU, { space: 'app', runs: [], machine: [], own: [], ...(unavailable ? { unavailable } : {}) })

  test('blocked, short as Not available, with the words of the list', () => {
    expect(room((key) => key === HAIKU)).toMatchObject({ state: 'blocked', short: 'Not available', words: 'Claude/claude-haiku-5-5 is not on the available models list.' })
    // a model of the list, or no list: room, as ever
    expect(room((key) => key === 'claude/other').state).toBe('room')
    expect(room().state).toBe('room')
  })

  test('a 0 in the caps keeps its own words, and the list is the live one the source hands in', () => {
    const zero = roomOf(HAIKU, { space: 'app', runs: [], machine: [{ pattern: HAIKU, max: 0 }], own: [], unavailable: () => true })
    expect(zero).toMatchObject({ state: 'blocked', short: 'Blocked' })
    setModels('claude', CLAUDE)
    setScope('claude', scopePatterns('claude-opus-*'))
    expect(roomOf(HAIKU, { space: 'app', runs: [], machine: [], own: [], unavailable: excludedKey })).toMatchObject({ state: 'blocked', short: 'Not available' })
    expect(roomOf('claude/claude-opus-5-5', { space: 'app', runs: [], machine: [], own: [], unavailable: excludedKey }).state).toBe('room')
  })
})

describe('the Limits page names what blocks the tasks held as blocked', () => {
  const held = (id: string, blockedBy?: { zero: boolean; unavailable: boolean }) => ({ id, space: '~', spaceName: 'home', why: 'blocked' as const, words: 'x', ...(blockedBy ? { blockedBy } : {}) })
  const title = (...facts: ReturnType<typeof held>[]) => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    const view = limitsView({
      now: NOW,
      settings: s,
      host: HOST,
      machineName: HOST,
      matrix: { machine: { id: placeId.machine(HOST), name: HOST }, slots: [], plain: [], rows: [], catalog: {} },
      summary: { at: NOW, providers: [], spaces: [], warnings: [], caps: { all: '', machine: '', place: placeId.machine(HOST), spaces: [] } },
      runs: [],
      held: facts,
      working: 0,
      waitingOnYou: 0,
      workingIn: {},
      herdr: true,
      advisor: [],
      reviews: [],
      queue: { queued: [], scheduled: [], todo: [], merges: [], behindYou: { tasks: 0, roots: [] } } as never,
      known: [],
    })
    return view.waiting.groups.find((g) => g.id === 'blocked')?.title
  }

  test('0 allowed as before, off the list, or either', () => {
    expect(title(held('B-1'))).toBe('Every model blocked (0 allowed)')
    expect(title(held('B-1', { zero: true, unavailable: false }))).toBe('Every model blocked (0 allowed)')
    expect(title(held('B-1', { zero: false, unavailable: true }))).toBe('Every model not on the available list')
    expect(title(held('B-1', { zero: false, unavailable: true }), held('B-2', { zero: true, unavailable: false }))).toBe('Every model blocked or not available')
  })
})
