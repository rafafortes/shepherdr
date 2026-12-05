// pi.openrouterList, the Settings row of OpenRouter's list for pi (openrouter.ts): its section, levels and what it takes (refuse),
// that writing it reaches models.ts (pi's list is then read with OpenRouter's), that a seeded Settings never sets the live switch,
// and that the human alone sets it. Every read is a fake fetch: no test reaches the network.
import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { humanOnlyKey, OPENROUTER_LIST_KEY } from '../shared/priority-keys.ts'
import { CATALOG, refuse, Settings } from '../server/live/settings.ts'
import { read, setOpenRouterFetch, setOpenRouterList } from '../server/live/models.ts'
import { home } from '../server/store.ts'
import { tmp } from './tmp.ts'

const KEY = 'pi.openrouterList'
const PUBLISHED = 'openrouter/stealth/tinsel-alpha'

/** a fake fetch that answers OpenRouter's list with one free model pi does not list, and records the URLs it was asked */
function openRouterFetch() {
  const asked: string[] = []
  const f = (async (input: string | URL | Request) => {
    asked.push(String(input))
    const data = [
      {
        id: 'stealth/tinsel-alpha',
        created: 1796352012,
        context_length: 1048576,
        pricing: { prompt: '0', completion: '0' },
        architecture: { output_modalities: ['text'] },
        supported_parameters: ['tools'],
      },
    ]
    return new Response(JSON.stringify({ data }), { status: 200 })
  }) as unknown as typeof fetch
  return { f, asked }
}

/** read('pi') with a fake pi first on PATH, which lists one model of its own */
async function readPi(bin: string) {
  const path = process.env.PATH
  const saved = process.env.PI_CODING_AGENT_DIR
  process.env.PATH = `${bin}:${path}`
  process.env.PI_CODING_AGENT_DIR = tmp('openrouter-setting-pi-home')
  try {
    return await read('pi')
  } finally {
    process.env.PATH = path
    if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = saved
  }
}

function fakePi() {
  const bin = tmp('openrouter-setting-bin')
  writeFileSync(join(bin, 'list.txt'), 'provider  model  context  thinking  images\nopenrouter  nvidia/x:free  1M  no  no\n')
  writeFileSync(
    join(bin, 'pi'),
    `#!/bin/sh
case "$1" in
  --list-models) cat '${join(bin, 'list.txt')}' ;;
  --help) printf '%s\\n' '  --thinking <level>  Set thinking level: off, minimal, low, medium, high' ;;
esac
`,
  )
  chmodSync(join(bin, 'pi'), 0o755)
  return bin
}

const ids = (c: { models: { id: string }[] } | undefined) => c?.models.map((m) => m.id)

describe('the pi.openrouterList setting', () => {
  afterEach(() => {
    setOpenRouterList(false)
    setOpenRouterFetch(undefined)
    rmSync(join(home(), 'settings.json'), { force: true })
  })

  test('its row sits in Available models after pi models shown, off by default, set Everywhere or for one machine but not a space', () => {
    expect(OPENROUTER_LIST_KEY).toBe(KEY)
    const rows = CATALOG.find((x) => x.name === 'Available models')?.rows ?? []
    const at = rows.findIndex((r) => r.key === 'pi.models')
    expect(rows[at + 1]).toEqual(expect.objectContaining({ key: KEY, value: 'off', options: ['off', 'on'], levels: ['all', 'machine'] }))
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.pick(KEY)).toEqual({ value: 'off', from: 'default' })
    expect(s.set(KEY, 'on', { space: 'web' }).ok).toBe(false)
  })

  test('refuses anything but off and on, with the two named', () => {
    expect(refuse(KEY, 'on')).toBeUndefined()
    expect(refuse(KEY, 'off')).toBeUndefined()
    expect(refuse(KEY, 'yes')).toBe('Pick one of: off · on.')
    expect(refuse(KEY, 'On')).toBe('Pick one of: off · on.')
  })

  test("writing on reaches models.ts: pi's list then takes OpenRouter's, and this machine's off wins over Everywhere's on", async () => {
    const bin = fakePi()
    const list = openRouterFetch()
    setOpenRouterFetch(list.f)
    const live = new Settings()
    expect(live.set(KEY, 'on', 'all').ok).toBe(true)
    expect(ids(await readPi(bin))).toEqual(['openrouter/nvidia/x:free', PUBLISHED])
    expect(list.asked).toEqual(['https://openrouter.ai/api/v1/models'])
    expect(live.set(KEY, 'off', 'machine').ok).toBe(true)
    expect(ids(await readPi(bin))).toEqual(['openrouter/nvidia/x:free'])
    expect(list.asked.length).toBe(1)
  })

  test('a write of several values at once reaches models.ts as well', async () => {
    const bin = fakePi()
    const list = openRouterFetch()
    setOpenRouterFetch(list.f)
    expect(new Settings().setMany([{ key: KEY, value: 'on', level: 'all' }])).toEqual({ ok: true })
    expect(ids(await readPi(bin))).toEqual(['openrouter/nvidia/x:free', PUBLISHED])
    expect(list.asked.length).toBe(1)
  })

  test('the value a file holds reaches the switch when Settings loads; a seeded Settings never sets the live one', async () => {
    const bin = fakePi()
    setOpenRouterFetch(openRouterFetch().f)
    writeFileSync(join(home(), 'settings.json'), JSON.stringify({ everywhere: { [KEY]: 'on' } }))
    new Settings()
    expect(ids(await readPi(bin))).toEqual(['openrouter/nvidia/x:free', PUBLISHED])
    expect(new Settings({ everywhere: {}, machine: {}, spaces: {} }).set(KEY, 'off', 'all').ok).toBe(true)
    expect(ids(await readPi(bin))).toEqual(['openrouter/nvidia/x:free', PUBLISHED])
  })

  test('the human alone sets it: a chat context is refused', () => {
    expect(humanOnlyKey(KEY)).toBe(true)
  })
})
