// A review round the human can watch (SHE-182): the round's reviewer starts interactive in a new tab of the task's herdr
// worktree space, beside the task's agent, read-only where its CLI supports it (pi and OpenCode keep bash to run git; the
// prompt forbids changes). Shepherdr sends it the prompt, waits in the foreground for its
// findings, reads them from the reviewer's *own* CLI log (the readers Shepherdr already uses for its agents, never the
// screen), and closes the pane. A pane that cannot open, or a CLI that will not start, is the one reason to fall back to
// the headless line (prompts.ts reviewRunLine) — the pane is not a silent replacement for a review.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { home } from '../store.ts'
import { applyAccountEnv, baseKind, claudeConfigDirFor, isClaude } from './cli-accounts.ts'
import { herdr } from './herdr.ts'
import { mirrorSession, opencodeLogPath } from './opencode.ts'
import { completeLaunch, sendWhenReady, startPaneAgent } from './pane-agent.ts'
import { REVIEW_RUN_TIMEOUT, type Reviewer, reviewerPaneArgs } from './prompts.ts'
import { claudeLogPath, findLog, piSessionDir } from './readers/find.ts'
import { LogTail, readerFor } from './readers/index.ts'
import type { LogEvent } from './readers/types.ts'
import { NEW_DIRECTORY } from './screen.ts'
import { taskTmpDir } from './task-tmp.ts'

/** the herdr calls the pane round makes; the real `herdr` is the default, tests pass a fake with the same shape */
export interface PaneHerdr {
  workspaces(): Promise<{ workspace_id: string; label: string }[]>
  createTab(workspace_id: string, label: string, cwd: string, env?: Record<string, string>): Promise<{ root_pane: { pane_id: string } }>
  agent(target: string): Promise<unknown>
  start(name: string, kind: string, pane_id: string, args?: string[]): Promise<unknown>
  prompt(target: string, text: string): Promise<unknown>
  visible(pane_id: string): Promise<string>
  paneKeys(pane_id: string, keys: string[]): Promise<unknown>
  closePane(pane_id: string): Promise<unknown>
}

/** what the round needs from the world; the sleep and clock are injectable so a test does not wait 15 minutes */
export interface RoundDeps {
  h?: PaneHerdr
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  timeout?: number
  poll?: number
  /** how long an error in the reviewer's log may stand with nothing of the reviewer's own work after it before the round
   *  gives up on it (ms); a CLI retries a failed request itself, and agy's longest wait between two tries was 22 s */
  errorGrace?: number
  /** where to look for the reviewer's transcript; defaults to the CLI's own log, found by cwd, session and start time */
  findings?: (kind: string, cwd: string, since: number, session?: string, exclude?: string) => Promise<Findings>
  onStep?: (words: string) => void
}

/** what one read of the reviewer's own transcript says */
export interface Findings {
  file?: string
  text: string
  done: boolean
  /** a provider cut-off or sign-out: a review that cannot run is a failure, not an empty verdict. Only an error the
   *  reviewer has not gone on from: nothing of its own work (a turn start, its words, a step) comes after it */
  error?: string
  /** the log's own id of that error, so a second error tells from the first (the round's grace window starts again) */
  errorId?: string
}

export interface RoundResult {
  /** the pane that was opened, when there was one; the caller closes it on fallback too */
  pane?: string
  args?: string[]
  /** the reviewer's last plain message */
  findings: string
  /** the turn was cut by the timeout or a provider error: findings are partial, marked as such for the task agent */
  cutShort?: boolean
  /** the reviewer's own provider error (quota hit, sign-out): the round could not finish, even if it wrote some text */
  error?: string
  /** why a pane could not be used: the caller prints the headless line and leaves the round for `--done` */
  failed?: string
}

/** how long a reviewer's error may stand with nothing after it before the round fails on it: a CLI retries a failed provider
 *  request by itself (agy waited 11.7, 15.4, 19.0 and 21.8 s between four tries and then went on), so a round does not give
 *  up on the first error it reads. A quota or a sign-out has nothing after it and fails this long after it, not at 900 s */
export const REVIEW_ERROR_GRACE = 45_000

/** the names herdr accepts: [a-z][a-z0-9_-]{0,31}; a round's reviewer is named after its task and role */
const paneName = (id: string) => `shep-${id.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-review`

/** the startup screens Shepherdr answers itself, as it does for its own launches (SHE-134): never left waiting */
const DIALOG = /trust this folder|do you trust|trust the authors|allow external imports|external (claude|md) import|yes,? i trust/i

/** what a round says when its Claude Code reviewer stops on the "new directory" screen: Shepherdr trusts the folder it adds
 *  before it starts (trustAddedDir), so the screen means that trust did not take, and a bare Enter on it picks No */
const newDirectoryWords = (dir: string) =>
  `Claude Code stopped at its "Adding a new directory" screen for ${dir}: the trust Shepherdr writes for it did not cover it, and Shepherdr never answers that screen for a folder it did not trust`

async function answerStartup(h: PaneHerdr, pane: string, sleep: (ms: number) => Promise<void>, dir: string) {
  for (let i = 0; i < 8; i++) {
    const screen = await h.visible(pane).catch(() => '')
    // never a bare Enter on it: that is No. A round that cannot go on says so at once instead of waiting 15 minutes
    if (NEW_DIRECTORY.test(screen)) throw new Error(newDirectoryWords(dir))
    if (!DIALOG.test(screen)) return
    await h.paneKeys(pane, ['enter']).catch(() => undefined)
    await sleep(400)
  }
}

/** how many looks a prompt that went in gets to show it was taken, a poll apart: about ten seconds at the real poll */
const TAKEN_LOOKS = 10

/** the start of a prompt as a screen shows it (blanks squeezed out: a screen wraps lines where it likes) */
const squeezed = (t: string) => t.replace(/\s+/g, '')
const SEEN_START = 24

/**
 * The prompt was taken: its reviewer works (herdr says so, or its own log shows work), not left in its input box. A reviewer
 * stopped on the "new directory" screen the prompt was typed into, or one whose input still shows the start of the prompt
 * after the looks, fails the round at once: waiting out the 15 minutes would only end in nothing (WEB-225)
 */
async function promptTaken(h: PaneHerdr, o: { name: string; pane: string; prompt: string; dir: string; sleep: (ms: number) => Promise<void>; poll: number; begun: () => Promise<boolean> }) {
  const start = squeezed(o.prompt).slice(0, SEEN_START)
  for (let i = 0; i < TAKEN_LOOKS; i++) {
    const screen = await h.visible(o.pane).catch(() => '')
    if (NEW_DIRECTORY.test(screen)) throw new Error(newDirectoryWords(o.dir))
    const status = ((await h.agent(o.name).catch(() => undefined)) as { agent_status?: string } | undefined)?.agent_status
    if (status === 'working' || (await o.begun())) return
    if (i === TAKEN_LOOKS - 1 && start.length >= SEEN_START && squeezed(screen).includes(start)) throw new Error("its prompt stayed in the reviewer's input box: the CLI did not take it")
    await o.sleep(o.poll)
  }
}

/** the reviewer's own transcript path: where a session we named lands, never "the newest log in the worktree", which
 *  could be the task agent's own chat (the reviewer runs in that very worktree). codex and agy name their sessions
 *  themselves, so those are filtered by start time and by the log that was already there before this round. */
function sessionLog(kind: string, cwd: string, since: number, session?: string, exclude?: string): string | undefined {
  if (session && isClaude(kind)) return claudeLogPath(cwd, session, claudeConfigDirFor(kind))
  if (session && kind === 'opencode') return opencodeLogPath(home(), session)
  if (session && kind === 'pi') {
    const dir = piSessionDir(cwd)
    try {
      return readdirSync(dir)
        .filter((f) => f.endsWith(`_${session}.jsonl`))
        .map((f) => join(dir, f))
        .sort()
        .at(-1)
    } catch {
      return undefined
    }
  }
  const newest = findLog(kind, cwd, since)
  return newest && newest !== exclude ? newest : undefined
}

/** the last plain message of a CLI log: its reader's `agent` events, latest text per id, in write order. `done` is its
 *  end-of-turn marker — all five readers emit one. A timeout reads whatever is there, so a cut round keeps its findings
 *  (SHE-180's rule) instead of starting over. An error event is a failed review, not a silent empty one — unless the reviewer
 *  went on from it: a CLI retries a failed provider request itself (agy, pi), and a model response, a step or a new turn
 *  after the error is the reviewer's own work, so that error is not the end of its review. */
export async function readFindings(kind: string, cwd: string, since: number, session?: string, exclude?: string): Promise<Findings> {
  const reader = readerFor(kind)
  if (!reader) return { text: '', done: false }
  const file = sessionLog(kind, cwd, since, session, exclude)
  if (!file) return { text: '', done: false }
  // OpenCode keeps its transcript in its own database: the log path is only a mirror, made on the first read. Do that
  // here, before checking that the file exists, or a round that starts before the first poll can never see its findings.
  if (kind === 'opencode' && session) {
    try {
      mirrorSession(session, file)
    } catch {
      // a database not written yet is just an empty read this poll; the next one tries again
    }
  }
  if (!existsSync(file)) return { text: '', done: false }
  const events: LogEvent[] = new LogTail(file, reader).readAll()
  let text = ''
  let done = false
  let error: string | undefined
  let errorId: string | undefined
  for (const e of events) {
    // the reviewer's own work after an error: it went on, so the error is not where its review ended, and the turn that
    // the error closed is not the turn it is in now
    if (error !== undefined && (e.kind === 'turn-start' || e.kind === 'agent' || e.kind === 'step' || e.kind === 'step-end')) {
      error = errorId = undefined
      done = false
    }
    if (e.kind === 'agent') text = e.text
    else if (e.kind === 'turn-end') done = true
    else if (e.kind === 'error') {
      done = true
      error = e.text
      errorId = e.id
    }
  }
  return { file, text: text.trim(), done, error, ...(errorId !== undefined ? { errorId } : {}) }
}

/**
 * Open the round's reviewer in a pane, send it the prompt, wait for its findings and close the pane. Every failure to
 * open or start it is reported as `failed` with nothing else done: a review that could not run must be said, never
 * passed off as one that found nothing. On a timeout the pane is closed and whatever the reviewer had written comes
 * back marked `cutShort`.
 */
export async function runReviewInPane(
  o: {
    id: string
    round: number
    reviewer: Reviewer
    cwd: string
    workspace: string
    prompt: string
    env: Record<string, string>
    trust?: (cwd: string, kind: string, env: Record<string, string>) => void
    /** trust a folder this round adds to a Claude Code reviewer (trust.ts trustAddedDir); the reviewer's account env says
     *  which config it is written in. Unset: nothing is written */
    trustDir?: (dir: string, kind: string, env: Record<string, string>) => void
    prepare?: (kind: string, chat: string, reviewer: Reviewer) => Promise<{ session?: string; sessionId?: string; extra?: string[] }>
  } & RoundDeps,
): Promise<RoundResult> {
  const h = o.h ?? herdr
  const sleep = o.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const timeout = o.timeout ?? REVIEW_RUN_TIMEOUT
  const poll = o.poll ?? 1000
  const grace = o.errorGrace ?? REVIEW_ERROR_GRACE
  const start = o.now?.() ?? Date.now()
  const kind = o.reviewer.kind
  const chat = `${o.id}/Reviewer`
  let pane: string | undefined
  let name: string | undefined
  const step = (s: string) => o.onStep?.(s)
  const now = o.now ?? Date.now
  // the caller's stream drops an idle connection after 120 s. Every wait calls `heartbeat` before its next herdr call
  // (one call can itself take 70 s), and the findings loop uses the same beat, so no phase can leave it silent.
  let beat = start + 60_000
  const heartbeat = () => {
    const at = now()
    if (at >= beat) {
      step(`Review round ${o.round} is still waiting for ${o.id}'s reviewer pane (${kind}).`)
      beat = at + 60_000
    }
  }

  try {
    // a task's worktree has a herdr space of its own; its agent's tab is one tab in it, the reviewer's another. A space
    // that closed with its agent's last pane is reopened by the task's own launch path before a round can be counted.
    const ws = (await h.workspaces()).find((w) => w.label === o.workspace)
    if (!ws) throw new Error(`${o.workspace} has no herdr space: its task's agent pane is not open`)
    const env = applyAccountEnv(o.env, kind)
    pane = (await h.createTab(ws.workspace_id, `${o.id} reviewer`, o.cwd, env)).root_pane.pane_id
    name = paneName(o.id)
    o.trust?.(o.cwd, kind, env)
    // the folder the reviewer is told to read the earlier round's findings in (--add-dir, Claude Code only): its screen for a
    // folder the config never trusted is answered before it can come up, by trusting the one folder that holds every
    // task's own, in the account's config
    const readDir = taskTmpDir(o.id)
    if (isClaude(kind)) o.trustDir?.(dirname(readDir), kind, env)
    const prepared = (await o.prepare?.(kind, chat, o.reviewer)) ?? {}
    const session = prepared.sessionId ?? prepared.session
    const read = o.findings ?? readFindings
    // the log already there is the task agent's: a round run in the same worktree must never read its last message as
    // the reviewer's. codex and agy name their sessions themselves, so this is how those two are told apart.
    const before = await read(kind, o.cwd, 0)
    const args = [...reviewerPaneArgs(o.reviewer, { ...prepared, cwd: o.cwd, readDir }), ...(prepared.extra ?? [])]
    step(`Review round ${o.round} is opening ${o.id}'s reviewer pane (${kind}).`)
    // the same start a task's agent uses: a tab's shell may not be ready on the first call, herdr may drop a launch,
    // and it may leave the name pending until it is asked for. Only then is the pane one herdr will take a prompt for.
    await startPaneAgent(h, name, baseKind(kind), pane, args, { sleep, now, onTry: heartbeat, forMs: 180_000 })
    await completeLaunch(h, name)
    await answerStartup(h, pane, sleep, readDir)
    await sendWhenReady(h, name, o.prompt, { sleep, poll: o.poll, now, onTry: heartbeat, onWait: heartbeat, forMs: 60_000 })
    await promptTaken(h, {
      name,
      pane,
      prompt: o.prompt,
      dir: readDir,
      sleep,
      poll,
      begun: async () => {
        const got = await read(kind, o.cwd, start - 2000, session, before.file)
        return !!(got.file || got.text || got.done)
      },
    })
    // said only once the pane really runs the reviewer: a round that fell back must never say "running in a pane"
    step(`Review round ${o.round} running in a pane: ${o.id} reviewer (${kind}).`)

    let text = ''
    let done = false
    const until = start + timeout
    // the error the reviewer's log ends in now, and when this round first saw it: a CLI retries a failed provider request
    // by itself, so the round waits for the reviewer to go on before it fails on an error (a new error starts the wait again)
    let erred: { id: string; since: number } | undefined
    for (;;) {
      const got = await read(kind, o.cwd, start - 2000, session, before.file)
      text = got.text || text
      done = got.done
      const at = now()
      if (at >= beat) {
        step(`Review round ${o.round} is still running in ${o.id}'s reviewer pane (${kind}).`)
        beat = at + 60_000
      }
      // a signed-out or quota-hit reviewer fails after the grace window, instead of holding the round for the full 900 s.
      // Text written before the error is still useful, but the round was cut short, not a finished review (the check below
      // must come before `done && text`: an error event sets done too, so the old order returned a preamble as a complete
      // review). An error the reviewer goes on from is no error here: readFindings reports none once its work follows it.
      if (got.error) {
        const id = `${got.errorId ?? ''}|${got.error}`
        if (erred?.id !== id) {
          erred = { id, since: at }
          step(
            `Review round ${o.round}: ${o.id}'s reviewer (${kind}) logged an error (${got.error.replace(/\s+/g, ' ').slice(0, 200)}); waiting ${Math.round(grace / 1000)} s to see whether it goes on.`,
          )
        }
        if (at - erred.since >= grace) return { pane, args, findings: text, cutShort: true, error: got.error }
      } else erred = undefined
      if (!got.error && done && text) break
      if (now() >= until) {
        step(`Review round ${o.round}'s pane timed out after ${Math.round(timeout / 1000)} s; keeping what it wrote so far.`)
        return { pane, args, findings: text, cutShort: true, ...(got.error ? { error: got.error } : {}) }
      }
      await sleep(poll)
    }
    return { pane, args, findings: text }
  } catch (e) {
    return { pane, findings: '', failed: (e as Error).message || String(e) }
  } finally {
    if (pane) await h.closePane(pane).catch(() => undefined)
  }
}

/** read the round's prompt file by reference (never pasted into a shell word): Shepherdr wrote it when the round was
 *  counted, and the task agent passes its name */
export function readPromptFile(path: string): string {
  if (!existsSync(path)) throw new Error(`No prompt file ${path}; write the reviewer's short prompt to a file first`)
  return readFileSync(path, 'utf8')
}
