// The models OpenRouter publishes, for pi's list (pi.openrouterList). pi's own copy of OpenRouter's catalog lags: a free
// model released the day before was missing from it, though pi still runs it by id. So with the setting on, pi's list also
// takes the public list OpenRouter serves at its models URL: no key, and nothing of this machine in the request. Only the
// text models that take tools are kept; a router or an alias is left out, since its id names a choice OpenRouter makes.
// A failed read keeps the list saved last, for a day, in openrouter-models.json (Shepherdr's home).
import type { ModelMeta } from '../../shared/model-catalog.ts'
import { home, readJson, writeJson } from '../store.ts'
import type { Model } from './models.ts'

/** the public list of OpenRouter's models: no key, no account */
export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models'
/** the whole read: a server that hangs is no answer */
const TIMEOUT_MS = 20_000
/** a list saved longer ago than this is no longer told as current */
const DAY = 24 * 3_600_000
/** the last list that was read, in Shepherdr's home */
const FILE = 'openrouter-models.json'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** a number as a finite one: a number, or the string OpenRouter writes its prices in */
function finite(v: unknown): number | undefined {
  const n = typeof v === 'string' ? (v.trim() ? Number(v) : NaN) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

/** a price per token as a price per million tokens, the unit pi's own list uses; the multiplication's float noise is cut */
const perMillion = (v: unknown): number | undefined => {
  const n = finite(v)
  return n === undefined ? undefined : Number((n * 1e6).toPrecision(12))
}

/**
 * The text models of OpenRouter's public list that take tools, named as pi's list names them (openrouter/<id>): each with its
 * price per million tokens, its context window and its release, and the thinking levels when it reasons. A router (auto, free…)
 * and an alias (~provider/name-latest) are left out, and so is an entry with a negative price: OpenRouter writes -1 for a price
 * that varies with the model a router picks, so such an entry has no price of its own to keep. Any other shape is nothing, never
 * a throw.
 */
export function parseOpenRouter(json: unknown, thinking: string[]): Model[] {
  if (!isRecord(json)) return []
  const data = json.data
  if (!Array.isArray(data)) return []
  const out: Model[] = []
  for (const m of data) {
    if (!isRecord(m) || typeof m.id !== 'string' || !m.id) continue
    const modal = isRecord(m.architecture) ? m.architecture.output_modalities : undefined
    const params: unknown[] = Array.isArray(m.supported_parameters) ? m.supported_parameters : []
    if (!Array.isArray(modal) || modal.length !== 1 || modal[0] !== 'text' || !params.includes('tools')) continue
    if (m.id.startsWith('openrouter/') || m.id.startsWith('~')) continue
    const pricing: Record<string, unknown> = isRecord(m.pricing) ? m.pricing : {}
    // a negative price is a router's mark (a price that varies), whatever the id says: left out with the routers
    if ([pricing.prompt, pricing.completion].some((p) => (finite(p) ?? 0) < 0)) continue
    const input = perMillion(pricing.prompt)
    const output = perMillion(pricing.completion)
    const context = finite(m.context_length)
    const created = finite(m.created)
    // kept because it takes tools (checked above), so that is what it says of itself
    const meta: ModelMeta = {
      ...(input !== undefined && output !== undefined ? { cost: { input, output } } : {}),
      ...(context !== undefined && context > 0 ? { context } : {}),
      ...(created !== undefined && created > 0 ? { released: created * 1000 } : {}),
      tools: true,
    }
    const id = `openrouter/${m.id}`
    out.push({ id, label: id, efforts: params.includes('reasoning') ? [...thinking] : [], meta })
  }
  return out
}

/**
 * One GET of the public list: its JSON, or undefined when the answer is not a 200, the request fails, the body is not JSON or the
 * deadline passes. Only two headers go out, no key, no cookie and nothing of this machine or its user. The deadline is raced as
 * well as signalled, so a fetch that ignores its signal still ends.
 */
export async function fetchOpenRouter(fetchFn: typeof fetch = fetch, timeoutMs = TIMEOUT_MS): Promise<unknown | undefined> {
  const ctl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      ctl.abort()
      resolve(undefined)
    }, timeoutMs)
  })
  const read = async (): Promise<unknown> => {
    const res = await fetchFn(OPENROUTER_MODELS_URL, { method: 'GET', headers: { accept: 'application/json', 'user-agent': 'shepherdr' }, signal: ctl.signal })
    return res.status === 200 ? await res.json() : undefined
  }
  try {
    return await Promise.race([read().catch(() => undefined), deadline])
  } finally {
    clearTimeout(timer)
  }
}

/** the saved list: when it was read, and the models it held */
interface Saved {
  at: number
  models: Model[]
}

/**
 * What pi's list adds from OpenRouter now. A read that holds a model is saved and returned. A read that fails or holds none gives
 * the saved list back while it is under a day old, else nothing: an empty answer never overwrites the list saved before it.
 */
export async function publishedOpenRouter(now: number, thinking: string[], fetchFn?: typeof fetch, dir = home()): Promise<Model[]> {
  const models = parseOpenRouter(await fetchOpenRouter(fetchFn), thinking)
  if (models.length) {
    writeJson(FILE, { at: now, models }, dir)
    return models
  }
  const saved = readJson<Partial<Saved>>(FILE, {}, dir)
  return Array.isArray(saved.models) && typeof saved.at === 'number' && now - saved.at < DAY ? saved.models : []
}
