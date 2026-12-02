// Extra Claude Code accounts (CLI aliases) configured in <shepherdr-home>/accounts.json.
// Only Claude Code supports multiple logins via CLAUDE_CONFIG_DIR here:
//   - codex: uses CODEX_HOME (not installed on this host; base schema keeps room for it later)
//   - pi / opencode: already multi-provider harnesses (pi.<provider>, opencode.<provider>)
//   - agy: single fixed home (~/.gemini/antigravity-cli), no official multi-login config-dir env var
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { home } from '../store.ts'

export interface CliAccount {
  id: string
  base: 'claude'
  label: string
  configDir: string
}

const ID_RE = /^claude-[a-z0-9][a-z0-9-]*$/
const MAX_ID_LEN = 32
const RESERVED_IDS = new Set(['claude', 'claude-code', 'claudecode', 'codex', 'pi', 'opencode', 'agy'])
const RESERVED_LABELS = new Set(['claude code', 'codex', 'pi', 'opencode', 'antigravity', 'oh my pi', 'mastra code', 'github copilot', 'qoder'])

const trimSlash = (p: string) => (p.length > 1 ? p.replace(/[/\\]+$/, '') : p)
const defaultClaudeHome = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')

function expandConfigDir(raw: string): string {
  const s = raw.trim()
  if (s === '~') return resolve(homedir())
  if (s.startsWith('~/')) return resolve(homedir(), s.slice(2))
  return resolve(s)
}

function parseAccounts(raw: unknown, file: string): CliAccount[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    console.warn(`shepherdr: ignoring ${file}: expected a JSON object`)
    return []
  }
  const out: CliAccount[] = []
  const seenLabels = new Set<string>()
  for (const [id, value] of Object.entries(raw)) {
    if (!ID_RE.test(id) || id.length > MAX_ID_LEN || RESERVED_IDS.has(id)) {
      console.warn(`shepherdr: ignoring account "${id}" in ${file}: id must match /^claude-[a-z0-9][a-z0-9-]*$/ (max ${MAX_ID_LEN} chars)`)
      continue
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      console.warn(`shepherdr: ignoring account "${id}" in ${file}: entry must be an object`)
      continue
    }
    const entry = value as Record<string, unknown>
    if (entry.base !== 'claude') {
      console.warn(`shepherdr: ignoring account "${id}" in ${file}: unsupported base ${JSON.stringify(entry.base)} (only "claude" is supported)`)
      continue
    }
    if (typeof entry.configDir !== 'string' || !entry.configDir.trim()) {
      console.warn(`shepherdr: ignoring account "${id}" in ${file}: configDir is required`)
      continue
    }
    const label = typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : `Claude Code (${id.slice('claude-'.length)})`
    const labelKey = label.toLowerCase()
    if (RESERVED_LABELS.has(labelKey) || seenLabels.has(labelKey)) {
      console.warn(`shepherdr: ignoring account "${id}" in ${file}: label "${label}" collides with an existing CLI or account`)
      continue
    }
    seenLabels.add(labelKey)
    out.push({ id, base: 'claude', label, configDir: expandConfigDir(entry.configDir) })
  }
  return out
}

function loadAccounts(dir: string): CliAccount[] {
  const file = join(dir, 'accounts.json')
  if (!existsSync(file)) return []
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    console.warn(`shepherdr: could not read ${file}: ${(e as Error).message}`)
    return []
  }
  if (!text.trim()) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (e) {
    console.warn(`shepherdr: ignoring invalid ${file}: ${(e as Error).message}`)
    return []
  }
  return parseAccounts(parsed, file)
}

const CHECK_MS = 2000
let cache: { dir: string; stamp: string; list: CliAccount[]; checkedAt: number } | undefined
let override: CliAccount[] | undefined
const listeners = new Set<() => void>()

function stampOf(dir: string): string {
  try {
    const st = statSync(join(dir, 'accounts.json'))
    return `${st.mtimeMs}:${st.size}`
  } catch {
    return 'missing'
  }
}

function notify() {
  for (const fn of listeners) fn()
}

/** Register a callback invoked whenever the active accounts list reloads. Returns an unsubscribe function. */
export function onAccountsReload(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Configured Claude accounts for the active Shepherdr home (or a specific directory), auto-reloading on file changes. */
export function accounts(dir?: string): CliAccount[] {
  if (dir === undefined && override !== undefined) return override
  const target = dir ?? home()
  if (dir !== undefined && dir !== home()) return loadAccounts(target)
  const now = Date.now()
  if (cache && cache.dir === target && now - cache.checkedAt < CHECK_MS) return cache.list
  const stamp = stampOf(target)
  if (!cache || cache.dir !== target || cache.stamp !== stamp) {
    cache = { dir: target, stamp, list: loadAccounts(target), checkedAt: now }
    notify()
  } else {
    cache.checkedAt = now
  }
  return cache.list
}

/** Force a reload of accounts.json from disk and notify listeners when reloading the active home. */
export function reloadAccounts(dir?: string): CliAccount[] {
  if (dir === undefined) {
    override = undefined
    cache = undefined
    return accounts()
  }
  const list = loadAccounts(dir)
  if (dir === home()) {
    override = undefined
    cache = { dir, stamp: stampOf(dir), list, checkedAt: Date.now() }
    notify()
  }
  return list
}

/** Override configured accounts in tests; pass undefined to restore reading from accounts.json. */
export function setAccountsForTest(list: CliAccount[] | undefined): void {
  override = list
  if (list === undefined) {
    cache = undefined
    accounts()
    return
  }
  notify()
}

/** IDs of all configured Claude accounts. */
export function accountIds(dir?: string): string[] {
  return accounts(dir).map((a) => a.id)
}

/** Look up a configured account by its CLI kind id (case-insensitive). */
export function accountOf(kind?: string, dir?: string): CliAccount | undefined {
  if (typeof kind !== 'string') return undefined
  const k = kind.trim().toLowerCase()
  if (!k.startsWith('claude-')) return undefined
  return accounts(dir).find((a) => a.id === k)
}

/** Underlying CLI binary kind for an account id (e.g. 'claude-work' -> 'claude'), or kind itself. */
export function baseKind(kind: string): string {
  if (!kind) return kind
  return accountOf(kind)?.base ?? kind
}

/** Whether kind is Claude Code or one of its configured extra accounts. */
export function isClaude(kind: string | undefined): boolean {
  return !!kind && baseKind(kind) === 'claude'
}

/** Environment overrides needed to run a configured account, or {} for built-in kinds. */
export function accountEnv(kind: string): Record<string, string> {
  const a = accountOf(kind)
  return a ? { CLAUDE_CONFIG_DIR: a.configDir } : {}
}

/**
 * Return a fresh copy of env with the account's CLAUDE_CONFIG_DIR applied.
 * When switching back to default claude or another CLI, deletes CLAUDE_CONFIG_DIR only if it matches a configured
 * account's configDir, so an external/test CLAUDE_CONFIG_DIR is never clobbered.
 */
export function applyAccountEnv(env: Record<string, string> | undefined, kind: string): Record<string, string> {
  const out = { ...(env ?? {}) }
  const a = accountOf(kind)
  if (a) {
    out.CLAUDE_CONFIG_DIR = a.configDir
    return out
  }
  if (out.CLAUDE_CONFIG_DIR && accounts().some((x) => x.configDir === out.CLAUDE_CONFIG_DIR)) {
    delete out.CLAUDE_CONFIG_DIR
  }
  return out
}

/**
 * Prepare environment for spawned headless processes (quota probe, return probe, advisor):
 * copies baseEnv, unsets CLAUDE_SECURESTORAGE_CONFIG_DIR when an account is used, and sets CLAUDE_CONFIG_DIR.
 */
export function spawnAccountEnv(baseEnv: Record<string, string | undefined>, kind: string): Record<string, string | undefined> {
  const out = { ...baseEnv }
  const a = accountOf(kind)
  if (a) {
    delete out.CLAUDE_SECURESTORAGE_CONFIG_DIR
    out.CLAUDE_CONFIG_DIR = a.configDir
  }
  return out
}

/** Resolve the Claude config directory for a kind, preferring an explicit env override, then account configDir, fallback, or default home. */
export function claudeConfigDirFor(kind: string, env?: Record<string, string>, fallback?: string): string {
  return env?.CLAUDE_CONFIG_DIR || accountOf(kind)?.configDir || fallback || defaultClaudeHome()
}

/** Deduplicated list of the default Claude home and every configured account's configDir. */
export function allClaudeHomes(dir?: string): string[] {
  return [...new Set([defaultClaudeHome(), ...accounts(dir).map((a) => a.configDir)])]
}

/** Determine which Claude CLI kind owns a log file path (longest configured account projects prefix first, else default claude). */
export function claudeKindForLog(file: string): string | undefined {
  const under = (dir: string) => file.startsWith(`${trimSlash(dir)}/`)
  const sorted = [...accounts()].sort((a, b) => b.configDir.length - a.configDir.length)
  for (const a of sorted) {
    if (under(join(a.configDir, 'projects'))) return a.id
  }
  if (under(join(defaultClaudeHome(), 'projects'))) return 'claude'
  return undefined
}
