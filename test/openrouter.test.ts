// OpenRouter's public list for pi (server/live/openrouter.ts): which of its models are kept and how they read, the one request
// that is made, what a failed read keeps, and that a model it publishes is found by its id. Every read here is a fake fetch:
// no test reaches the network.
import { describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { freeOf } from '../shared/model-catalog.ts'
import { fetchOpenRouter, OPENROUTER_MODELS_URL, parseOpenRouter, publishedOpenRouter } from '../server/live/openrouter.ts'
import { findModel, modelsOf, setModels, withPublished, type CliModels } from '../server/live/models.ts'
import { readJson } from '../server/store.ts'
import { tmp } from './tmp.ts'

const NOW = Date.UTC(2026, 11, 5, 9)
const HOUR = 3_600_000
const THINKING = ['low', 'medium', 'high']

/** one entry of OpenRouter's list, shaped as the public answer shapes it (the fields the reader looks at, others left out) */
const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  created: 1796352012,
  context_length: 1048576,
  pricing: { prompt: '0', completion: '0' },
  architecture: { modality: 'text->text', input_modalities: ['text'], output_modalities: ['text'] },
  supported_parameters: ['max_tokens', 'tools'],
  ...over,
})
const answer = (...entries: unknown[]) => ({ data: entries })

describe('parseOpenRouter: the models kept from the list', () => {
  test('a free model with no :free in its id is kept at a price of 0, and freeOf says it is free by its cost', () => {
    const [m] = parseOpenRouter(answer(entry('stealth/tinsel-alpha')), THINKING)
    expect(m).toEqual({
      id: 'openrouter/stealth/tinsel-alpha',
      label: 'openrouter/stealth/tinsel-alpha',
      efforts: [],
      meta: { cost: { input: 0, output: 0 }, context: 1048576, released: 1796352012_000, tools: true },
    })
    expect(m && freeOf(m.id, m.meta)).toBe('cost')
  })

  test('a :free model is kept too, and a paid one carries its price per million tokens, with the thinking levels where it reasons', () => {
    const got = parseOpenRouter(
      answer(
        entry('recursive/flint-v1.1:free', { pricing: { prompt: '0', completion: '0' } }),
        entry('qwen/qwen4-35b-a3b', { pricing: { prompt: '0.00000006', completion: '0.00000036' }, supported_parameters: ['tools', 'reasoning'] }),
      ),
      THINKING,
    )
    expect(got.map((m) => [m.id, m.efforts, m.meta?.cost])).toEqual([
      ['openrouter/recursive/flint-v1.1:free', [], { input: 0, output: 0 }],
      ['openrouter/qwen/qwen4-35b-a3b', THINKING, { input: 0.06, output: 0.36 }],
    ])
    const [, paid] = got
    expect(paid && freeOf(paid.id, paid.meta)).toBeUndefined()
  })

  test('a router, an alias, an image model and a model without tools are dropped, and so is a model whose architecture is no text', () => {
    expect(
      parseOpenRouter(
        answer(
          entry('openrouter/auto'),
          entry('~google/gemini-hydrogen-latest'),
          entry('google/gemini-nano-banana', { architecture: { output_modalities: ['image', 'text'] } }),
          entry('acme/no-tools', { supported_parameters: ['max_tokens'] }),
          entry('acme/no-architecture', { architecture: null }),
        ),
        THINKING,
      ),
    ).toEqual([])
  })

  test('an entry with a negative price is left out, whatever its id: OpenRouter writes -1 for a price that varies, a router picks the price; a price of 0 is kept', () => {
    const got = parseOpenRouter(
      answer(
        entry('typesafe/jev-router', { pricing: { prompt: '-1', completion: '-1' } }),
        entry('nvidia/switchyard', { pricing: { prompt: '-1', completion: '0' } }),
        entry('acme/priced-out', { pricing: { prompt: '0', completion: '-1' } }),
        entry('acme/zero', { pricing: { prompt: '0', completion: '0' } }),
      ),
      THINKING,
    )
    expect(got.map((m) => [m.id, m.meta?.cost])).toEqual([['openrouter/acme/zero', { input: 0, output: 0 }]])
  })

  test('prices and sizes as strings or numbers; a price that is no number leaves the cost out, a zero or missing size leaves it out too', () => {
    const got = parseOpenRouter(
      answer(
        entry('n/one', { pricing: { prompt: 0.000001, completion: 0.000002 } }),
        entry('n/two', { pricing: { prompt: '0.000003', completion: 0.000004 } }),
        entry('n/three', { pricing: { prompt: 'soon', completion: '0' }, context_length: 0 }),
        entry('n/four', { pricing: {}, created: undefined }),
      ),
      [],
    )
    expect(got.map((m) => m.meta)).toEqual([
      { cost: { input: 1, output: 2 }, context: 1048576, released: 1796352012_000, tools: true },
      { cost: { input: 3, output: 4 }, context: 1048576, released: 1796352012_000, tools: true },
      { released: 1796352012_000, tools: true },
      { context: 1048576, tools: true },
    ])
  })

  test('every model kept says it takes tools: that is why it was kept, so the policy can tell it from one that takes none', () => {
    const got = parseOpenRouter(answer(entry('a/one'), entry('a/two', { supported_parameters: ['reasoning', 'tools'] })), THINKING)
    expect(got.map((m) => m.meta?.tools)).toEqual([true, true])
  })

  test('an answer of any other shape gives nothing, and never throws', () => {
    for (const odd of [null, 'list', 3, {}, { data: 'nope' }, { data: [null, 3, 'x', { id: 5 }, { id: '' }] }]) expect(parseOpenRouter(odd, THINKING)).toEqual([])
  })
})

/** a fake fetch: what each request got back, and every request it was asked */
function fakeFetch(answerTo: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const asked: { url: string; init?: RequestInit }[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: String(input), init })
    return answerTo(String(input), init)
  }) as unknown as typeof fetch
  return { fetchImpl, asked }
}

describe('fetchOpenRouter: one plain GET of the public list', () => {
  test('a 200 gives its JSON; the request is the list, with two headers and no key or cookie', async () => {
    const { fetchImpl, asked } = fakeFetch(() => new Response(JSON.stringify(answer(entry('a/b'))), { status: 200 }))
    expect(await fetchOpenRouter(fetchImpl)).toEqual(answer(entry('a/b')))
    expect(OPENROUTER_MODELS_URL).toBe('https://openrouter.ai/api/v1/models')
    expect(asked.map((r) => r.url)).toEqual(['https://openrouter.ai/api/v1/models'])
    const [first] = asked
    expect(first?.init?.method).toBe('GET')
    expect(first?.init?.headers).toEqual({ accept: 'application/json', 'user-agent': 'shepherdr' })
  })

  test('a 500 gives nothing, and so does a request that throws', async () => {
    expect(await fetchOpenRouter(fakeFetch(() => new Response('oops', { status: 500 })).fetchImpl)).toBeUndefined()
    expect(
      await fetchOpenRouter(
        fakeFetch(() => {
          throw new TypeError('fetch failed')
        }).fetchImpl,
      ),
    ).toBeUndefined()
  })

  test('a body that is not JSON gives nothing', async () => {
    expect(await fetchOpenRouter(fakeFetch(() => new Response('<html>down</html>', { status: 200 })).fetchImpl)).toBeUndefined()
  })

  test('a server that hangs gives nothing once the deadline passes, and its request is aborted', async () => {
    const { fetchImpl, asked } = fakeFetch(() => new Promise<Response>(() => undefined))
    expect(await fetchOpenRouter(fetchImpl, 20)).toBeUndefined()
    expect(asked[0]?.init?.signal?.aborted).toBe(true)
  })
})

describe('publishedOpenRouter: the list kept for a day when a read fails', () => {
  const good = () => fakeFetch(() => new Response(JSON.stringify(answer(entry('stealth/tinsel-alpha'))), { status: 200 })).fetchImpl
  const failing = () => fakeFetch(() => new Response('oops', { status: 500 })).fetchImpl
  const empty = () => fakeFetch(() => new Response(JSON.stringify(answer()), { status: 200 })).fetchImpl

  test('a good read is returned and saved as openrouter-models.json with the time it was read', async () => {
    const dir = tmp('openrouter-good')
    const got = await publishedOpenRouter(NOW, THINKING, good(), dir)
    expect(got.map((m) => m.id)).toEqual(['openrouter/stealth/tinsel-alpha'])
    expect(readJson('openrouter-models.json', {}, dir)).toEqual({ at: NOW, models: got })
  })

  test('a failed read gives back the list saved last, while that list is under a day old', async () => {
    const dir = tmp('openrouter-failed')
    const saved = await publishedOpenRouter(NOW, THINKING, good(), dir)
    expect(await publishedOpenRouter(NOW + 23 * HOUR, THINKING, failing(), dir)).toEqual(saved)
  })

  test('a saved list a day old or more is no longer told as current: a failed read gives nothing', async () => {
    const dir = tmp('openrouter-stale')
    await publishedOpenRouter(NOW, THINKING, good(), dir)
    expect(await publishedOpenRouter(NOW + 24 * HOUR, THINKING, failing(), dir)).toEqual([])
  })

  test('a read that parses to nothing does not overwrite the saved list, and nothing saved gives nothing', async () => {
    const dir = tmp('openrouter-empty')
    expect(await publishedOpenRouter(NOW, THINKING, empty(), dir)).toEqual([])
    expect(readJson('openrouter-models.json', {}, dir)).toEqual({})
    const saved = await publishedOpenRouter(NOW, THINKING, good(), dir)
    expect(await publishedOpenRouter(NOW + HOUR, THINKING, empty(), dir)).toEqual(saved)
    expect(readJson('openrouter-models.json', {}, dir)).toEqual({ at: NOW, models: saved })
  })
})

describe("a model whose price varies is no free model in pi's list", () => {
  test('pi prices openrouter/typesafe/jev-router at 0, OpenRouter publishes it at -1 and -1: with the list on it has no price, takes no tools and is not free', () => {
    // a second entry keeps the published list from being empty, since an empty list changes nothing
    const published = parseOpenRouter(answer(entry('typesafe/jev-router', { pricing: { prompt: '-1', completion: '-1' } }), entry('stealth/tinsel-alpha')), THINKING)
    expect(published.map((m) => m.id)).toEqual(['openrouter/stealth/tinsel-alpha'])
    const pi: CliModels = {
      models: [{ id: 'openrouter/typesafe/jev-router', label: 'openrouter/typesafe/jev-router', efforts: [], meta: { cost: { input: 0, output: 0 }, context: 262144 } }],
      efforts: [],
    }
    const [jev] = withPublished(pi, published).models
    expect(jev?.meta).toEqual({ context: 262144, tools: false })
    expect(jev && freeOf(jev.id, jev.meta)).toBeUndefined()
  })
})

describe('a model OpenRouter publishes and pi lacks', () => {
  test('is found by its id once it is in pi’s list, and is kept out of the menus where pi’s enabledModels names others', () => {
    const dir = tmp('openrouter-enabled')
    writeFileSync(join(dir, 'settings.json'), '{"enabledModels":["openrouter/nvidia/*"]}')
    const saved = process.env.PI_CODING_AGENT_DIR
    process.env.PI_CODING_AGENT_DIR = dir
    try {
      const pi: CliModels = { models: [{ id: 'openrouter/nvidia/x:free', label: 'openrouter/nvidia/x:free', efforts: [] }], efforts: [] }
      setModels('pi', withPublished(pi, parseOpenRouter(answer(entry('stealth/tinsel-alpha')), [])))
      expect(findModel('pi', 'openrouter/stealth/tinsel-alpha')?.id).toBe('openrouter/stealth/tinsel-alpha')
      const c = modelsOf('pi')
      expect(c?.models.map((m) => m.id)).toEqual(['openrouter/nvidia/x:free'])
      expect(c?.others?.map((m) => m.id)).toContain('openrouter/stealth/tinsel-alpha')
    } finally {
      setModels('pi', undefined)
      if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR
      else process.env.PI_CODING_AGENT_DIR = saved
    }
  })
})
