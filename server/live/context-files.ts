// Which instruction files (AGENTS.md, CLAUDE.md) a task's agent reads: tasks.contextFiles. A CLI looks for them in its
// working directory and in every folder above it, and a task's worktree usually sits under the home folder, so each
// task agent used to inherit whatever the human keeps there (a long manual about the machine, none of it about the task)
// next to the repository's own file. With `worktree` a task agent keeps the worktree's own files, its CLI's user-level
// instructions and Shepherdr's own, and nothing from the folders above. With `project` it also loses its CLI's user-level
// instructions: the worktree's own files and Shepherdr's. What each CLI offers for that (checked against
// Claude Code 2.1.333, pi 1.7.0, OpenCode 2.3.2; Codex from its source, Antigravity from its documentation and the
// human's own test):
//   - Claude Code: `claudeMdExcludes` in the settings file Shepherdr passes with --settings (claudeExcludes below). It
//     applies to the user memory too (its CLAUDE.md and rules folder in the config folder, and what that file imports
//     with @): its schema says "User, Project, and Local memory types", and a stand-in model server saw none of a user
//     memory, its import and its rules in a request when they were listed, and all of them when they were not.
//   - pi: --no-context-files, which also drops pi's agent-directory file, so what pi would have kept is put back in its
//     appended system prompt (piContext below), the agent directory's file only with `worktree`.
//   - Codex: reads from its project root (the folder with a .git, a worktree's own) down, never above it.
//   - Antigravity: reads from where it starts up to the repository root, and stops there.
//   - OpenCode: reads every folder from its working directory up to the home folder, and has no setting, flag or
//     environment variable of its own for that (agents.ts, `narrowed`, says what it leaves alone).
import { dirname, join } from 'node:path'
import { BOX, boxHome } from './box.ts'
import * as fs from './mfs.ts'

/** the folders above `cwd`, nearest first, up to the root */
export function foldersAbove(cwd: string): string[] {
  const out: string[] = []
  for (let dir = dirname(cwd), last = cwd; dir !== last; last = dir, dir = dirname(dir)) out.push(dir)
  return out
}

/** a path where it may stand in a glob: Claude Code matches `claudeMdExcludes` entries as picomatch patterns and reads a
 *  backslash as a separator, so a character a pattern would take for its own is written as a one-character class */
export const globSafe = (path: string) => path.replace(/[*?[\]{}()]/g, (c) => (c === '[' ? '[[]' : c === ']' ? '[]]' : `[${c}]`))

/** what a folder can hold for Claude Code that counts as an instruction file: its project memory (CLAUDE.md, and AGENTS.md
 *  where the folder has no CLAUDE.md), its local memory and its rules folder. Both names are listed: once the CLAUDE.md of
 *  a folder is excluded, the AGENTS.md beside it is read in its place */
const CLAUDE_FILES = ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude/AGENTS.md', '.claude/rules/**']

/** where a path really is; the path itself when that can't be told (it is not there) */
function real(path: string): string {
  try {
    return fs.realpathSync(path)
  } catch {
    return path
  }
}

/** what Claude Code's user memory is, in its config folder: its CLAUDE.md (and what that imports with @, which is dropped with
 *  it) and its rules folder */
const CLAUDE_USER_FILES = ['CLAUDE.md', 'rules/**']

/**
 * The `claudeMdExcludes` of a task agent kept to its worktree: every instruction file Claude Code could read in a folder
 * above `cwd` (and above the folder `cwd` links to, where they differ), by absolute path or glob. With `worktree` Claude
 * Code's own user memory, in its config folder, is never listed: that folder can also be some folder's `.claude`, and its
 * entries are skipped there. With `project` it is listed, by the folder as it is written and where it really is (Claude Code
 * matches the user memory by the first only), so the agent keeps the worktree's own files and nothing else.
 */
export function claudeExcludes(cwd: string, configDir: string, level: 'worktree' | 'project' = 'worktree'): string[] {
  const homes = new Set([configDir, real(configDir)])
  const own = level === 'project' ? new Set<string>() : homes
  const out = new Set<string>()
  for (const dir of new Set([...foldersAbove(cwd), ...foldersAbove(real(cwd))]))
    for (const file of CLAUDE_FILES) {
      if (file.startsWith('.claude/') && own.has(join(dir, '.claude'))) continue
      out.add(`${dir === '/' ? '' : globSafe(dir)}/${file}`)
    }
  if (level === 'project') for (const dir of homes) if (dir.startsWith('/') && dir !== '/') for (const file of CLAUDE_USER_FILES) out.add(`${globSafe(dir)}/${file}`)
  return [...out]
}

/** Claude Code's config folder for this agent: its own environment's, else the CLAUDE_CONFIG_DIR of this server (not
 *  another machine's), else `.claude` in the home folder of the machine it runs on */
export const claudeConfigDir = (env?: Record<string, string>) => env?.CLAUDE_CONFIG_DIR || (BOX ? undefined : process.env.CLAUDE_CONFIG_DIR) || join(boxHome(), '.claude')

/** pi's agent directory (settings, its user-level AGENTS.md): PI_CODING_AGENT_DIR, a leading ~ the home folder, else
 *  `.pi/agent` in the home folder of the machine it runs on */
export function piAgentDir(env?: Record<string, string>) {
  const dir = env?.PI_CODING_AGENT_DIR || (BOX ? undefined : process.env.PI_CODING_AGENT_DIR)
  if (!dir) return join(boxHome(), '.pi', 'agent')
  return dir === '~' ? boxHome() : dir.startsWith('~/') ? join(boxHome(), dir.slice(2)) : dir
}

/** the files pi takes for a folder's instructions, in its order: the first regular one it finds wins, the others are not read */
const PI_FILES = ['AGENTS.override.md', 'AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD']

/** the instruction file pi reads in one folder (pi's own pick, loadContextFileFromDir), with its text */
function piFileIn(dir: string): { path: string; text: string } | undefined {
  for (const name of PI_FILES) {
    const path = join(dir, name)
    try {
      if (fs.statSync(path).isFile()) return { path, text: fs.readFileSync(path, 'utf8').replace(/^﻿/, '') }
    } catch {
      // not there, or not readable: pi goes on to the next name too
    }
  }
}

/**
 * What a task agent started with `--no-context-files` still has of pi's instruction files, written for the system prompt
 * pi appends: the agent directory's file, then the worktree's own, as pi lists them. Without an agent directory
 * (`project`) only the worktree's own. Empty when there is none.
 */
export function piContext(cwd: string, agentDir?: string): string {
  const files = [agentDir ? piFileIn(agentDir) : undefined, piFileIn(cwd)].filter((f): f is { path: string; text: string } => !!f)
  if (!files.length) return ''
  return [
    '# Project context',
    agentDir
      ? "Instructions kept for you from the files pi reads: your worktree's own and pi's own user-level one. The instruction files of the folders above your worktree are left out on purpose (Settings, Tasks, Instruction files)."
      : "Instructions kept for you from the file pi reads in your worktree. The instruction files of the folders above your worktree and pi's own user-level one are left out on purpose (Settings, Tasks, Instruction files).",
    ...files.map((f) => `## ${f.path}\n\n${f.text.trim()}`),
  ].join('\n\n')
}

/**
 * The host rules file of tasks.hostRules, as text for a task agent's instructions. Nothing for no file; a file that
 * can't be read says so in the server's log, once for this start, and the agent starts without it.
 */
export function hostRulesText(path: string): string {
  if (!path) return ''
  try {
    const text = fs.readFileSync(path, 'utf8').replace(/^﻿/, '').trim()
    if (!text) console.error(`shepherdr: the host rules file ${path} (tasks.hostRules) is empty; this task's agent starts without it`)
    return text
  } catch (e) {
    console.error(`shepherdr: could not read the host rules file ${path} (tasks.hostRules): ${(e as Error).message}; this task's agent starts without it`)
    return ''
  }
}

/** the host rules in a task agent's instructions: what they are, then the text as it is */
export const hostRulesPrompt = (text: string) =>
  text ? `Host rules (a short digest of this machine's rules, standing in for the instruction files of the folders above your worktree, which you do not get):\n\n${text}` : ''
