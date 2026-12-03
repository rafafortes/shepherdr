// Settings → Models → Available models, the live source's side: the read action lists each CLI's models with which are
// available and where a model is still named (a slot, a cap, an agent that runs on it), a checkbox's write is the setting
// action at this machine's place, and "Move blocked models here" previews first and moves only when asked, in one write
// that also drops the Limits view kept for its interval.
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('models-available-source')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
// pi's own settings (enabledModels) are read from a folder of this file's own, never the host's
process.env.PI_CODING_AGENT_DIR = tmp('available-source-pi-home')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { setModels, setScope, opencodeList } = await import('../server/live/models.ts')
const { placeId } = await import('../server/live/places.ts')

const src = new LiveSource()
afterAll(() => {
  src.stop()
  for (const kind of ['claude', 'opencode']) {
    setModels(kind, undefined)
    setScope(kind, undefined)
  }
})

const m = (id: string, label = id) => ({ id, label, efforts: [] as string[] })
setModels('claude', { models: [m('claude-opus-5-5', 'Opus 5.5'), m('claude-haiku-5-5', 'Haiku 5.5')], efforts: [], default: 'claude-opus-5-5' })
setModels('opencode', opencodeList([m('opencode/minimax-m3.1-flash-free'), m('opencode/zen-paid'), m('opencode-go/deepseek-v4')]))

type View = Awaited<ReturnType<typeof read>>
const read = async () =>
  (await src.act({ type: 'models-available' })) as {
    place: string
    clis: { kind: string; text: string; models: { id: string; available: boolean; used: string[] }[] }[]
    move: { clis: { kind: string; text: string }[]; entries: { pattern: string; level: string }[]; untouched: number }
  }
const cli = (v: View, kind: string) => {
  const found = v.clis.find((c) => c.kind === kind)
  if (!found) throw new Error(`no ${kind}`)
  return found
}
const set = (key: string, value: string | null, place = placeId.machine()) => src.act({ type: 'setting', key, value, place })

describe('the models-available action', () => {
  test("reads this machine's place and every CLI's models, all available while nothing narrows them", async () => {
    const v = await read()
    expect(v.place).toBe(placeId.machine())
    expect(cli(v, 'claude').models.map((x) => [x.id, x.available])).toEqual([
      ['claude-opus-5-5', true],
      ['claude-haiku-5-5', true],
    ])
    expect(v.move).toMatchObject({ clis: [], entries: [], untouched: 0 })
  })

  test('a checkbox is the setting action at the machine: the list reads back, and a model an agent runs on and a cap on it are named', async () => {
    expect(await set('claude.models', 'claude-opus-5-5')).toEqual({ ok: true })
    const v = await read()
    expect(cli(v, 'claude')).toMatchObject({ text: 'claude-opus-5-5' })
    expect(cli(v, 'claude').models.map((x) => x.available)).toEqual([true, false])
    // an agent running on the model left out, and a cap on it, are named; the model keeps showing
    src.agents.records['T-1/Agent'] = {
      key: 'T-1/Agent',
      name: 'shep-t1',
      kind: 'claude',
      model: 'claude-haiku-5-5',
      cwd: process.env.SHEPHERDR_HOME,
      workspace: 'w',
      logs: [],
      started: Date.now(),
    } as never
    ;(src.agents as unknown as { status: (key: string) => string }).status = (key) => (key === 'T-1/Agent' ? 'working' : 'gone')
    await set('models.maxAtOnce', 'claude/claude-haiku-5-5=3')
    const used = cli(await read(), 'claude').models.find((x) => x.id === 'claude-haiku-5-5')?.used
    expect(used).toEqual(['cap 3 (this machine)', '1 running'])
    delete src.agents.records['T-1/Agent']
    await set('models.maxAtOnce', null)
    await set('claude.models', null)
  })
})

describe('the models-move-blocked action', () => {
  test('without apply it only says what it would do: the preview changes nothing', async () => {
    await set('models.maxAtOnce', 'opencode.opencode/zen-paid=0, opencode.opencode-go/deepseek-v4=0, claude/claude-opus-5-5=2')
    const before = JSON.stringify(src.settings.everywhere())
    const r = (await src.act({ type: 'models-move-blocked' })) as { ok: boolean; move: { clis: { kind: string; text: string }[]; entries: unknown[] } }
    expect(r.ok).toBe(true)
    expect(r.move.clis).toEqual([expect.objectContaining({ kind: 'opencode', text: 'opencode/minimax-m3.1-flash-free' })])
    expect(r.move.entries).toHaveLength(2)
    expect(src.settings.get('models.maxAtOnce')).toBe('opencode.opencode/zen-paid=0, opencode.opencode-go/deepseek-v4=0, claude/claude-opus-5-5=2')
    expect(src.settings.get('opencode.models')).toBe('all')
    expect(JSON.stringify(src.settings.everywhere())).toBe(before)
  })

  test('with apply it moves them in one write: the list at this machine, the zeros out of the caps, the cap above 0 kept, and the limits view dropped', async () => {
    const before = (await src.act({ type: 'limits-view' })) as { providers: { models: { atOnce: { own?: { max: number } } }[] }[] }
    expect(before.providers.some((p) => p.models.some((x) => x.atOnce.own?.max === 0))).toBe(true)
    const r = (await src.act({ type: 'models-move-blocked', apply: true })) as { ok: boolean }
    expect(r.ok).toBe(true)
    expect(src.settings.get('opencode.models')).toBe('opencode/minimax-m3.1-flash-free')
    expect(src.settings.get('models.maxAtOnce')).toBe('claude/claude-opus-5-5=2')
    // the Limits view is rebuilt: no model at 0 any more (it would be the kept one otherwise)
    const after = (await src.act({ type: 'limits-view' })) as typeof before
    expect(after.providers.some((p) => p.models.some((x) => x.atOnce.own?.max === 0))).toBe(false)
    // a second ask finds nothing to move, and moves nothing
    expect(((await src.act({ type: 'models-move-blocked', apply: true })) as { move: { entries: unknown[] } }).move.entries).toEqual([])
    expect(src.settings.get('models.maxAtOnce')).toBe('claude/claude-opus-5-5=2')
  })

  test('nothing moves by itself: reading the view or loading Settings leaves the zeros where they are', async () => {
    await set('models.maxAtOnce', 'opencode.opencode/zen-paid=0')
    await set('opencode.models', null)
    await read()
    await src.act({ type: 'models-summary' })
    await src.act({ type: 'models-matrix' })
    expect(src.settings.get('models.maxAtOnce')).toBe('opencode.opencode/zen-paid=0')
    expect(src.settings.get('opencode.models')).toBe('all')
    await set('models.maxAtOnce', null)
  })
})
