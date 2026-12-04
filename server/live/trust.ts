// Only task worktrees Shepherdr made are trusted here (and the folder that holds every task's temp folder, for the one
// Claude Code session that is given it: trustAddedDir). A human-picked space always keeps its CLI's first-run prompt.
// mfs routes config reads and atomic replacement to the worker's machine over SSH, just like its other own files.
// pi has no trust file for us to write: its task worktrees are trusted at launch with its own one-shot --approve flag
// (see taskWorktreeKey and agents.ts args()). agy is trusted the same way at launch (--settings), and opencode has no
// trust dialog. None of them has any of its own settings written here.
import { dirname, join } from 'node:path'
import { BOX, boxHome } from './box.ts'
import { accountOf, isClaude } from './cli-accounts.ts'
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from './mfs.ts'

/** The agents Shepherdr starts in a worktree it made: a task's `<id>/Agent` and its reviewer's `<id>/Reviewer`. A
 *  coordinator on a space the human picked has a place id with no '/', and keeps its CLI's own first-run prompt.
 *  This is the condition the header promises; the launch args use it for pi, where no trust file is written. */
export const taskWorktreeKey = (key: string) => key.includes('/')

/** Preserve every other setting and project. Refuse TOML shapes we cannot edit without changing their meaning. */
export function codexTrust(text: string, path: string): string {
  const parsed = Bun.TOML.parse(text) as { projects?: Record<string, { trust_level?: string }> }
  const header = `[projects.${JSON.stringify(path)}]`
  if (!parsed.projects?.[path]) {
    if (parsed.projects && !/^\s*\[\s*projects(?:\s*\]|\s*\.)/m.test(text)) throw new Error('Cannot safely extend this Codex projects table')
    const out = `${text.trimEnd()}\n\n${header}\ntrust_level = "trusted"\n`
    Bun.TOML.parse(out)
    return out
  }
  const lines = text.split('\n')
  let first = -1,
    end = lines.length
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(/^\s*\[\s*projects\s*\.\s*("(?:[^"\\]|\\.)*"|'[^']*')\s*\]\s*(?:#.*)?$/)
    if (h) {
      const key = h[1].startsWith('"') ? JSON.parse(h[1]) : h[1].slice(1, -1)
      if (key === path) {
        first = i
        continue
      }
    }
    if (first >= 0 && /^\s*\[/.test(lines[i])) {
      end = i
      break
    }
  }
  if (first < 0) throw new Error('Cannot safely edit this Codex projects table')
  const at = lines.findIndex((l, i) => i > first && i < end && /^\s*trust_level\s*=/.test(l))
  if (at >= 0) lines[at] = 'trust_level = "trusted"'
  else lines.splice(first + 1, 0, 'trust_level = "trusted"')
  const out = lines.join('\n')
  Bun.TOML.parse(out)
  return out
}

export function trustWorktree(path: string, kind: string, env: Record<string, string> = {}) {
  // claude and codex keep a trust file we write; pi (--approve), agy (--settings) and opencode (no dialog) are trusted
  // at launch instead, so there is nothing to write here. Only task worktrees Shepherdr made reach this call.
  trustPath(path, kind, env, 'task worktree')
}

/**
 * A folder Shepherdr itself adds to a Claude Code session with `--add-dir` (the review pane's reader of the task's temp
 * folder, prompts.ts reviewerPaneArgs). Since Claude Code 2.1.336 an added folder its config never trusted stops the start
 * at a screen of its own ("Adding a new directory … This session hasn't worked here before"), whose default answer is No;
 * persisted trust of a folder covers everything below it, so the one folder that holds every task's own (task-tmp.ts) is
 * trusted once per config directory, in the account's own (claude, claude-ceo, claude-thamara: `env`). Never a folder the
 * human adds through Settings flags: those stay theirs. Only Claude Code has this screen: no other CLI is given a folder.
 */
export function trustAddedDir(dir: string, kind: string, env: Record<string, string> = {}) {
  if (isClaude(kind)) trustPath(dir, kind, env, 'added folder')
}

function trustPath(path: string, kind: string, env: Record<string, string>, what: string) {
  if (!isClaude(kind) && kind !== 'codex') return
  const ownEnv = BOX ? env : { ...process.env, ...env }
  const claudeDir = isClaude(kind) ? env.CLAUDE_CONFIG_DIR || accountOf(kind)?.configDir || (BOX ? undefined : process.env.CLAUDE_CONFIG_DIR) : undefined
  if (process.env.NODE_ENV === 'test' && !(isClaude(kind) ? claudeDir : ownEnv.CODEX_HOME)) return
  const file = isClaude(kind) ? join(claudeDir || boxHome(), '.claude.json') : join(ownEnv.CODEX_HOME || join(boxHome(), '.codex'), 'config.toml')
  let tmp: string | undefined
  try {
    path = realpathSync(path)
    const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
    let out: string
    if (isClaude(kind)) {
      const config = text ? JSON.parse(text) : {}
      config.projects ??= {}
      config.projects[path] = { ...config.projects[path], hasTrustDialogAccepted: true }
      out = `${JSON.stringify(config, null, 2)}\n`
    } else out = codexTrust(text, path)
    if (out === text) return
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    tmp = `${file}.shepherdr-${process.pid}-${Date.now()}`
    writeFileSync(tmp, out, { mode: 0o600 })
    renameSync(tmp, file)
  } catch (e) {
    // A config we cannot update stays untouched: its trust prompt will be shown in the chat instead.
    console.warn(`shepherdr: could not trust ${what} ${path}: ${(e as Error).message}`)
  } finally {
    if (tmp) rmSync(tmp, { force: true })
  }
}
