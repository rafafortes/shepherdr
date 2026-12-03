// What each agent is told when Shepherdr starts it: its role, where the skills are, and how to report back. And the
// Settings block Shepherdr adds to the end of every new task's brief.
import { join } from 'node:path'
import { OLD_HEADS, SET_BY, SETTINGS_HEAD, type SetBy } from '../../shared/brief.ts'
import type { RaisedLevel } from '../../shared/priority.ts'
import type { Mode } from '../../shared/types.ts'
import { has } from '../plugins.ts'
import { ROOT } from '../root.ts'
import { agyReviewSettings } from './agy.ts'
import { BOX, helperDir } from './box.ts'
import { accountOf, baseKind } from './cli-accounts.ts'
import { flagWords } from './flags.ts'

/** where an agent finds Shepherdr's files: its checkout here; on another machine the helper's copy (install.ts) */
const OWN = BOX ? helperDir(BOX.home) : ROOT

/** Shepherdr's skills, each in <name>/SKILL.md: shepherdr (every agent), shepherdr-coordinator (coordinators) and
 *  shepherdr-agent (task agents) */
export const SKILLS = join(OWN, 'skill')
const skill = (name: string) => join(SKILLS, name, 'SKILL.md')

/** how a command is written where its path has a space: as a shell needs it, and as the hook allows it */
const quoted = (path: string) => (path.includes(' ') ? `"${path}"` : path)

export const commandLine = (chat: string) =>
  `Your authoritative command is SHEPHERDR_CHAT=${JSON.stringify(chat)} ${quoted(join(OWN, 'bin', 'shepherdr'))}.${BOX ? '' : ` Write it out in full each time, as this line does, rather than the bare name shepherdr or $SHEPHERDR_COMMAND: only that form runs without a permission prompt, and a line with anything after the command still asks.`} Use it if a shell finds another shepherdr. Never start a server to repair command routing. For a deliberately targeted dev/demo server, use the repo command with --url <URL>.`

const base = (who: string, own: string) =>
  `You are ${who}, running inside Shepherdr (a herdr plugin the human uses from a phone, tablet or desktop). Read ${skill('shepherdr')} first (chat lines, cards, artifacts, the shepherdr command), then ${skill(own)} (your role's work). The human reads your replies in a calm chat: keep them short, plain and to the point.`

/** the How tasks work settings, as a brief's Settings block says them */
export interface Ways {
  /** the brief asks for a fresh-eyes review before it merges; how is the task agent's own call */
  review: boolean
  /** the least severity a finding needs to be fixed (SEVERITIES), and how many rounds of review at most */
  mustFix: string
  rounds: number
  merge: string
  /** shepherdr merge waits for GitHub's checks on the pull request; else the task's own quick checks are enough */
  waitChecks: boolean
}

/** the CLI, model and effort the brief suggests for its review; nothing for a CLI's own default */
export interface Reviewer {
  kind: string
  model?: string
  effort?: string
  /** extra launch flags for this CLI (SHEP-266), shown on the brief's Agent line */
  flags?: string[]
}

const REVIEWER_NAME: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', pi: 'pi', opencode: 'OpenCode', agy: 'Antigravity' }

/** how long a review round may run, whether its reviewer is in a pane (SHE-182) or headless (SHE-180). Not the
 *  45-minute reviewer *lease* in engine.ts (a different REVIEW_TIMEOUT): this is one round's wall clock. */
export const REVIEW_RUN_TIMEOUT = 900_000

/**
 * The exact foreground command a task agent runs for its round's headless reviewer — the fallback for when a pane
 * cannot open (SHE-182). `timeout 900` (not 540), stdin closed, and the CLI's progressive output redirected to a file
 * the agent reads if the run is cut. The prompt is a short file by
 * reference: the reviewer reads the diff itself with its own read-only tools (`git diff <merge-base>...HEAD`, `git log`,
 * the files) — a huge pasted diff once stalled a round for 540 s and printed nothing. The round's model and effort are in
 * the line too (each CLI spells them differently), so it is ready to run after `<prompt>` and `<out>` are filled in. The
 * interactive pane's words are `reviewerPaneArgs` below; both live here, the one place for the per-CLI words.
 *
 * The streaming flag of each CLI was checked against its `--help` and run end to end where the CLI was available;
 * codex's `--json` comes from its documented JSONL event stream, as it was not available to run here:
 * - claude: `-p --output-format stream-json --verbose --include-partial-messages` (stream-json needs --verbose; "text"
 *   prints only at the end; without --include-partial-messages a message is printed whole, so a cut mid-report loses it).
 *   `--disallowedTools` is variadic, so `--` terminates the options before the prompt;
 * - codex: `exec --json` (`-o` writes only the last message at the end — too late for a timeout);
 * - pi: `-p --mode json` (emits `message_update`/`thinking_delta` events as they are written);
 * - opencode: `run --standalone --agent plan --format json` (per-event JSON lines, plan agent read only);
 * - agy: `-p <prompt> --output-format stream-json --mode plan --dangerously-skip-permissions --settings …` — the prompt
 *   must follow `-p` immediately, or `-p` takes the next flag as its prompt (the repo's own agy calls do the same, in
 *   advisor.ts and return.ts). The bypass answers read-only commands that fail a permission check outside the sandbox
 *   (SHE-202); its session settings deny writes in the worktree and agy's URL and MCP tools. agy's plan mode is only a
 *   `/plan` prefix, not a tool-level block, so the prompt carries the read-only rule too (see agyReviewSettings in agy.ts).
 * All five can stream; none needs a "cannot stream" note. pi emits partial deltas and claude needs --include-partial-messages
 * for them; whether agy, opencode and codex also emit deltas before a message is complete was not verified. pi has no
 * read-only mode: `bash` is in its tool list only so the reviewer can run `git diff`/`git log`, and the prompt forbids
 * changes. agy's mode is a prompt prefix with session deny rules; the other three use the CLI's own read-only mode.
 */
const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export function reviewRunLine(r: Reviewer): string {
  const model = r.model && r.model !== 'default' ? r.model : undefined
  const effort = r.effort && r.effort !== 'default' ? r.effort : undefined
  const prompt = '"$(cat <prompt>)"'
  const out = '> <out> 2>&1 < /dev/null'
  switch (baseKind(r.kind)) {
    case 'claude': {
      const acc = accountOf(r.kind)
      const prefix = acc ? `env -u CLAUDE_SECURESTORAGE_CONFIG_DIR CLAUDE_CONFIG_DIR=${shellQuote(acc.configDir)} ` : ''
      // --disallowedTools is variadic: without `--` it swallows the prompt that follows (`... -- "prompt"` is the fix)
      return `${prefix}timeout 900 claude -p --output-format stream-json --verbose --include-partial-messages ${model ? `--model ${model} ` : ''}${effort ? `--effort ${effort} ` : ''}--permission-mode plan --disallowedTools Edit,Write,NotebookEdit -- ${prompt} ${out}`
    }
    case 'codex':
      // codex takes its effort from its own config, not a flag (as in oneShot), so only the model goes here
      return `timeout 900 codex exec -s read-only ${model ? `--model ${model} ` : ''}--json ${prompt} ${out}`
    case 'pi':
      return `timeout 900 pi -p --mode json --tools read,grep,find,ls,bash --no-session ${model ? `--model ${model} ` : ''}${effort ? `--thinking ${effort} ` : ''}${prompt} ${out}`
    case 'opencode':
      // OpenCode's model id carries the variant after `#`, as in oneShot and adviceArgs
      return `timeout 900 opencode run --standalone --agent plan --format json ${model ? `-m ${effort ? `${model}#${effort}` : model} ` : ''}${prompt} ${out}`
    case 'agy':
      // -p takes the token right after it as the prompt: `agy -p --flag "prompt"` fails with "took --flag as its prompt".
      // The JSON is single-quoted so the shell passes it as one argument (it holds only double quotes).
      return `timeout 900 agy -p ${prompt} --output-format stream-json --mode plan --dangerously-skip-permissions --settings '${agyReviewSettings()}' ${model ? `--model ${model} ` : ''}${effort ? `--effort ${effort} ` : ''}${out}`
    default:
      return `timeout 900 ${r.kind} ${model ? `--model ${model} ` : ''}${prompt} ${out}`
  }
}

/**
 * The same round's reviewer started *interactive* in a herdr pane, read-only, with the prompt to follow sent to it by
 * `runReviewInPane` (never as an argument: a prompt holds quotes and newlines). Kept beside `reviewRunLine` so the two
 * spellings of a CLI's model, effort and read-only mode stay in one place; the skill and the tests use these words.
 *
 * Checked against each CLI's installed `--help` where it is installed (codex is not on this host, so its flag is from
 * its docs, unverified here):
 * - claude: `--permission-mode plan` plus Edit/Write/NotebookEdit refused; trustWorktree answers "Trust this folder?"; the
 *   task's temp folder (where the earlier round's findings are) is readable with --add-dir
 * - codex: `--sandbox read-only` (documented, unverified); effort is a `-c` setting, as in the headless line
 * - pi: no permission system: the read tools (bash only to run git) are an allowlist and the prompt forbids changes;
 *   `--approve` answers the worktree-trust screen (SHE-134), `--no-mcp` keeps an extension from starting one
 * - opencode: its TUI has no model/agent flag; the session prepared for this round carries the model, effort and
 *   permissions that deny edit (its one write permission) and let it read the task's temp folder (the earlier round's
 *   findings) without asking, and `--session` opens it; `--standalone` keeps it in the pane's
 *   process tree
 * - agy: `--mode plan` is its planning prefix, `--dangerously-skip-permissions` answers the read-only commands that
 *   fail a permission check, and `--settings` trusts this worktree for the session only and denies writes in it plus
 *   URL and MCP tools (the mode itself does not block writes; see agyReviewSettings in agy.ts)
 */
export function reviewerPaneArgs(r: Reviewer, o: { sessionId?: string; session?: string; cwd?: string; modelId?: string; readDir?: string } = {}): string[] {
  const model = r.model && r.model !== 'default' ? r.model : undefined
  const effort = r.effort && r.effort !== 'default' ? r.effort : undefined
  const agyId = o.modelId ?? model
  switch (baseKind(r.kind)) {
    case 'claude':
      // --disallowedTools is variadic: it must come last (there is no prompt argument here — the prompt is typed in
      // later — but --model/--effort after it would be swallowed as tool names, as the headless line's `--` shows)
      return [
        ...(o.sessionId ? ['--session-id', o.sessionId] : []),
        // a later round reads the earlier round's findings file in the task's temp folder, outside the worktree: plan mode
        // would stop at a permission card for it. --add-dir is variadic, so it comes before the next flag
        ...(o.readDir ? ['--add-dir', o.readDir] : []),
        '--permission-mode',
        'plan',
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--effort', effort] : []),
        '--disallowedTools',
        'Edit,Write,NotebookEdit',
      ]
    case 'codex':
      return ['--sandbox', 'read-only', ...(model ? ['-m', model] : []), ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : [])]
    case 'pi':
      return [
        '--approve',
        '--no-mcp',
        '--tools',
        'read,grep,find,ls,bash',
        ...(o.sessionId ? ['--session-id', o.sessionId] : []),
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--thinking', effort] : []),
      ]
    case 'opencode':
      return ['--standalone', ...(o.session ? ['--session', o.session] : [])]
    case 'agy':
      // the same session-only trust as an agent's launch (agents.ts): otherwise a new reviewer process stops at agy's
      // trust screen. Its effort goes in the model id (agyModelId, computed by the caller): --effort conflicts with one
      // baked into that id, so it is never passed here. The bypass plus session deny rules let read-only git commands
      // through without leaving the reviewer free to write (SHE-202).
      return ['--mode', 'plan', '--dangerously-skip-permissions', '--settings', agyReviewSettings(o), ...(agyId ? ['--model', agyId] : [])]
    default:
      return model ? ['--model', model] : []
  }
}

/** "a headless Codex or a Codex subagent (its default model and effort)", "… Claude Code … (model opus, high effort)" */
export function reviewerWords(r: Reviewer) {
  const name = accountOf(r.kind)?.label ?? REVIEWER_NAME[r.kind] ?? r.kind
  const article = /^[aeiou]/i.test(name) ? 'an' : 'a'
  // OpenCode's headless run is its own command (the plan agent is its read-only one, as the advisor's run is)
  const headless =
    r.kind === 'opencode'
      ? `a headless OpenCode run (opencode run --standalone --agent plan …)`
      : r.kind === 'agy'
        ? `a headless Antigravity run (agy -p … --mode plan --model …)`
        : `a headless ${name}`
  const who = `${headless} or ${article} ${name} subagent`
  if (!r.model && !r.effort) return `${who} (its default model and effort)`
  return `${who} (${[r.model ? `model ${r.model}` : 'its default model', r.effort ? `${r.effort} effort` : 'its default effort'].join(', ')})`
}

/** a brief's Reviewer line: who reviews, and how a round asks which reviewer it runs with (`shepherdr review <id>`, which
 *  counts the round and names the reviewer the caps leave; `--done` when its review has finished). When the human set
 *  backup reviewers, the line also says who reviews instead where the one named cannot run at all, for that round only:
 *  a backup never replaces a finding, and every round asks the command again, so a primary that answers again reviews the
 *  next round */
export function reviewerLine(r: Reviewer, backup: Reviewer | Reviewer[] | undefined, id: string) {
  const all = backup === undefined ? [] : Array.isArray(backup) ? backup : [backup]
  const ask = `Each round, run \`shepherdr review ${id}\` first: it counts the round, writes your reviewer's prompt into this task's temp folder and names the file (a later round's prompt names the last round's findings to check the fixes against and what changed since the last reviewed commit, with the whole change for context only). Pass that file to \`shepherdr review ${id} --run <that-file>\`: it opens this round's reviewer in a herdr pane beside you, waits for its findings and closes the pane (it releases the reviewer itself). Pass the same file to a headless run or a subagent; write no prompt of your own. If a pane could not open, use the headless line it prints instead and run \`shepherdr review ${id} --done --findings <out>\` (the file the reviewer's output went to) when that review has finished: it records the commit this round reviewed, which your final commit must be before ready or merge while rounds are left, and keeps its findings, which the next round's reviewer checks your fixes against. A reviewer that errored, was cut off or wrote nothing reviewed nothing: run \`shepherdr review ${id} --done --failed\` instead (a pane round does it itself), which records nothing and gives the round back (it is not counted against Review rounds, up to 2 times for one task), then run \`shepherdr review ${id}\` again.`
  if (!all.length) return `Reviewer: ${reviewerWords(r)}. ${ask}`
  // a chain of them: each in turn, where the one before it cannot run either
  const rest = all.length > 1 ? `; where that one cannot run either, the next of, in turn: ${all.slice(1).map(reviewerWords).join('; ')}` : ''
  return `Reviewer: ${reviewerWords(r)}. ${ask} If that reviewer cannot run at all (out of allowance, signed out, its model is gone), review with ${reviewerWords(all[0])} instead for that round only${rest}, and say in your summary that you did.`
}

/** a reviewer's tags for its findings, the worst first */
export const SEVERITIES = ['critical', 'major', 'minor', 'trivial']

/** the Settings block's lines, by the settings each comes from (Settings → How tasks work shows each under its row) */
export type Said = 'review' | 'reviewer' | 'mustFix' | 'rounds' | 'merge' | 'agent'

/** what a brief's Settings block says: How tasks work, who reviews (and who does where that one cannot run at all), the
 *  agent it runs on (only so it knows), and who set the lines that differ from Shepherdr's own */
export interface Told {
  ways: Ways
  reviewer?: Reviewer
  /** the backup reviewer (or its chain, in turn), when the human set one: nothing, and the Reviewer line reads as it
   *  always has */
  fallback?: Reviewer | Reviewer[]
  agent?: Reviewer
  by?: Partial<Record<Said, SetBy>>
  /** the task's priority when it is not normal, with who set it and the reason given (none for a normal task: no line) */
  priority?: { level: RaisedLevel; by?: string; why?: string }
}

const plural = (xs: string[]) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

/** "Claude Code (its default model and effort)", "Codex (model gpt-5.5, high effort; extra flags --advisor=opus)" */
function onWords(r: Reviewer) {
  const name = accountOf(r.kind)?.label ?? REVIEWER_NAME[r.kind] ?? r.kind
  const flags = r.flags?.length ? `extra flags ${flagWords(r.flags)}` : ''
  if (!r.model && !r.effort) return `${name} (${['its default model and effort', flags].filter(Boolean).join('; ')})`
  return `${name} (${[r.model ? `model ${r.model}` : 'its default model', r.effort ? `${r.effort} effort` : 'its default effort', flags].filter(Boolean).join(', ')})`
}

/** what the Review rounds line says: the rounds are the number the human asked for, never more. Once they are used the
 *  agent fixes the last round's findings and says ready; Shepherdr notes in the Facts that the last fix was not reviewed
 *  again, and only the human adds a round (upstream's #1557: ready used to refuse that fix and make it cost a round) */
export const roundsLine = (rounds: number) => {
  const once = `fix what the last round found at or above Must fix, commit, run the checks and say ready without another round: Shepherdr notes in the Facts that the last fix was not reviewed again. Never ask for or wait on another round: only the human adds one.`
  return rounds > 1
    ? `Review rounds: ${rounds}. Stop when a round finds none to fix, at most ${rounds} rounds, the number the human asked for. Once all ${rounds} are used, ${once}`
    : `Review rounds: 1. One round, no review again. Once it is used, ${once}`
}

/** the Settings block's lines, each with what it comes from: plain words, each with its value first */
export function settingsLines(id: string, t: Told): { said: Said | 'priority'; text: string }[] {
  const w = t.ways
  const fix = SEVERITIES.slice(0, Math.max(1, SEVERITIES.indexOf(w.mustFix) + 1))
  const merge =
    w.merge === 'ask me first'
      ? `ask me first. Ask the human first, and merge (shepherdr merge ${id}) once they say yes.`
      : w.waitChecks
        ? `after GitHub checks. Merge it yourself once it works and all of GitHub's checks pass (shepherdr checks ${id}, then shepherdr merge ${id}).`
        : `on its own. Merge it yourself once it works (shepherdr merge ${id}). Wait only for checks your base branch requires; shepherdr checks ${id} waits for all of them.`
  // every line shows, review off too: nothing hidden, an override included
  const lines: { said: Said | 'priority'; text: string }[] = [
    { said: 'review', text: w.review ? 'Review: on. Have your change reviewed by fresh eyes before it merges.' : "Review: off. No review; the lines on reviewing below don't apply." },
    ...(t.reviewer ? [{ said: 'reviewer' as const, text: reviewerLine(t.reviewer, w.review ? t.fallback : undefined, id) }] : []),
    {
      said: 'mustFix',
      text: `Must fix: ${w.mustFix}. Findings are tagged ${SEVERITIES.join('/')}; fix ${fix.length === SEVERITIES.length ? 'all of them' : plural(fix)}${w.rounds > 1 ? ', then review again' : ''}.`,
    },
    { said: 'rounds', text: roundsLine(w.rounds) },
  ]
  lines.push({ said: 'merge', text: `Merge: ${merge}` })
  if (t.agent) lines.push({ said: 'agent', text: agentLine(t.agent) })
  if (t.priority) lines.push({ said: 'priority', text: priorityLine(t.priority) })
  // the priority line says who set it itself, and is no setting of Settings' to mark
  return lines.map((l) => ({ ...l, text: l.said === 'priority' ? l.text : marked(l.text, t.by?.[l.said]) }))
}

/** the block's Agent line: what the task's agent runs on, only so it knows */
const agentLine = (agent: Reviewer) => `Agent: ${onWords(agent)}. Only so you know what you run on.`

/** the line a non-normal task's Settings block gets: its level, who set it and why, in one line (a reason's own line
 *  breaks are gone, or the block would end there). It says what rides on the task, not how to work */
function priorityLine(p: NonNullable<Told['priority']>) {
  const first = p.level === 'critical' ? ' It also goes first in line to start.' : ''
  const why = p.why?.replace(/\s+/g, ' ').trim().replace(/\.+$/, '')
  return `Priority: ${p.level}${p.by ? `, set by ${p.by}` : ''}${why ? `: ${why}` : ''}.${first} Only so you know how much rides on this task.`
}

/** a block line's text, with who set it where it differs from Shepherdr's own default */
const marked = (text: string, by?: SetBy) => (by ? `${text} (${SET_BY[by]})` : text)

/** where a brief's Settings block starts (the head of the kind it has, as splitBrief reads it); -1 when there is none */
function blockAt(desc: string) {
  return [SETTINGS_HEAD, ...OLD_HEADS].map((h) => desc.lastIndexOf(h)).find((x) => x >= 0) ?? -1
}

/** a brief split into the coordinator's words and the Settings block Shepherdr ended it with (empty when it has none) */
export function splitBrief(desc: string): [work: string, how: string] {
  const i = blockAt(desc)
  return i < 0 ? [desc, ''] : [desc.slice(0, i).trimEnd(), desc.slice(i)]
}

/**
 * A brief with its Settings block's Reviewer line said again, for a reviewer Settings changed: who reviews now, the
 * backup reviewers too where the block says Review is on (its own Review line; `review`, when it has none), and who set
 * it. The words above the block and every other line of it stay byte for byte. A brief with no block, or with no
 * Reviewer line in it, comes back as it is.
 */
export function rebriefReviewer(desc: string, r: { id: string; reviewer: Reviewer; fallback?: Reviewer | Reviewer[]; review: boolean; by?: SetBy }): string {
  return rebriefBlock(desc, { id: r.id, reviewer: { h: r.reviewer, fallback: r.fallback, review: r.review, by: r.by } })
}

/**
 * A brief with some lines of its Settings block said again, for a task whose priority changed while it waited (its agent and
 * its reviewer are those of its new priority, and its Priority line says it): the Reviewer line as rebriefReviewer says it,
 * the Agent line, and the Priority line, put in place, added at the block's end where there is none, or (null) taken out. A
 * Reviewer or Agent line the block has none of is not added (a brief from before it had one), and every other line, and the
 * words above the block, stay byte for byte. A brief with no block comes back as it is.
 */
export function rebriefBlock(
  desc: string,
  r: {
    id: string
    reviewer?: { h: Reviewer; fallback?: Reviewer | Reviewer[]; review: boolean; by?: SetBy }
    agent?: { h: Reviewer; by?: SetBy }
    priority?: Told['priority'] | null
  },
): string {
  const i = blockAt(desc)
  if (i < 0) return desc
  const lines = desc.slice(i).split('\n')
  let end = blockEnd(lines)
  const at = (label: string) => lines.findIndex((l, j) => j > 0 && j < end && l.startsWith(`- ${label}: `))
  if (r.reviewer && at('Reviewer') >= 0) {
    const review = briefReview(desc) ?? r.reviewer.review
    lines[at('Reviewer')] = `- ${marked(reviewerLine(r.reviewer.h, review ? r.reviewer.fallback : undefined, r.id), r.reviewer.by)}`
  }
  if (r.agent && at('Agent') >= 0) lines[at('Agent')] = `- ${marked(agentLine(r.agent.h), r.agent.by)}`
  if (r.priority !== undefined) {
    const k = at('Priority')
    if (r.priority === null) {
      if (k >= 0) {
        lines.splice(k, 1)
        end--
      }
    } else if (k >= 0) lines[k] = `- ${priorityLine(r.priority)}`
    else {
      lines.splice(end, 0, `- ${priorityLine(r.priority)}`)
      end++
    }
  }
  return desc.slice(0, i) + lines.join('\n')
}

/** the number of lines of a block read from its head (lines[0]): its "- " lines, as readBrief reads them */
function blockEnd(lines: string[]) {
  const end = lines.findIndex((l, j) => j > 0 && !l.startsWith('- '))
  return end < 0 ? lines.length : end
}

/** whether a brief's Settings block says Review is on (true) or off (false); undefined when the brief has no such line */
export function briefReview(desc: string): boolean | undefined {
  const i = blockAt(desc)
  if (i < 0) return undefined
  const lines = desc.slice(i).split('\n')
  const line = lines.slice(1, blockEnd(lines)).find((l) => l.startsWith('- Review: '))
  return line === undefined ? undefined : line.startsWith('- Review: on.')
}

/** the Must fix level a brief's Settings block says ("Must fix: major. …"); undefined when it has none */
export function briefMustFix(desc: string): string | undefined {
  const i = blockAt(desc)
  if (i < 0) return undefined
  const lines = desc.slice(i).split('\n')
  const level = /^- Must fix: (\w+)\./.exec(lines.slice(1, blockEnd(lines)).find((l) => l.startsWith('- Must fix: ')) ?? '')?.[1]
  return level && SEVERITIES.includes(level) ? level : undefined
}

/** the line a waiting task's agent hears with its go when its reviewer changed while it waited: its brief was read
 *  before, so this says what the brief's Settings block says now */
export function reviewerChangedLine(line: string) {
  return `Your reviewer changed while you waited; your brief's Settings block now says: "${line}" Review with that reviewer from now on.`
}

/** the line a waiting task's agent hears with its go when its priority changed while it waited: its brief was read before, so
 *  this says what the brief's Settings block says now (none: it is back to normal, which that block has no line for) */
export function priorityChangedLine(level: RaisedLevel | undefined) {
  return level
    ? `Your task's priority changed while you waited: it is ${level} now, as your brief's Settings block says.`
    : "Your task's priority changed while you waited: it is normal now, so your brief's Settings block has no Priority line."
}

/**
 * The Settings block that ends every new task's brief: the human's defaults from Settings, one line each, each marked
 * where it differs from Shepherdr's own and by whom; nothing on how to do the work. The coordinator's words come first
 * and win where they differ, so a wish for one task needs no setting changed.
 */
export function settingsBlock(id: string, t: Told) {
  return `${SETTINGS_HEAD}\n${settingsLines(id, t)
    .map((l) => `- ${l.text}`)
    .join('\n')}`
}

/** a space's coordinator: its space's work; a home space's also its machine's (health, load and disk news, its
 *  processes, adding spaces); the main machine's home space's also every machine's overview (what needs the human,
 *  which alerts reach the phone, machine-wide alerts), as it can see every machine */
export function coordinatorPrompt(place: { role: 'space' | 'home' | 'main'; name: string; path?: string; machine: string; chat?: string }, mode: Mode) {
  const who = `the coordinator of the space ${place.name} on ${place.machine} (${place.path})`
  const duties =
    place.role === 'space'
      ? ''
      : place.role === 'home'
        ? `\n\nThis is ${place.machine}'s home space: you also look after the machine (its health, load and disk news, its processes) and add spaces on it when asked (shepherdr space add).`
        : `\n\nThis is the home space of the main machine, ${place.machine}: you also look after this machine (its health, load and disk news, its processes, adding spaces with shepherdr space add), and you keep the overview of every machine: what needs the human across them all (shepherdr task list shows every machine's tasks), which alerts reach the phone, and machine-wide alerts.`
  return `${base(who, 'shepherdr-coordinator')}\n\n${commandLine(place.chat ?? place.name)}${duties}

Autopilot is ${mode === 'autopilot' ? 'on' : 'off'} now. On Autopilot you get a heartbeat while idle, on its trigger: shepherdr heartbeat shows your HEARTBEAT.md and when, shepherdr heartbeat set changes it.`
}

export function taskPrompt(t: { id: string; branch: string; base: string; pr?: { taken?: boolean; number: number; branch?: string } }, times = '') {
  const taken = t.pr?.taken
    ? ` This task took pull request #${t.pr.number}${t.pr.branch ? ` (branch ${t.pr.branch})` : ''}: shepherdr pr and ready push your commits there, never opening a second one, and its checks and review come to you.`
    : ''
  return [
    base(`the agent of task ${t.id}`, 'shepherdr-agent'),
    commandLine(`${t.id}/Agent`),
    `You work in your own git worktree on branch ${t.branch} (from ${t.base}): commit there, and don't switch branches.${taken}`,
    times,
    has('browser') ? browserLine(t.id) : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** the shared browser, in a task's instructions (the skill says more) */
const browserLine = (id: string) => {
  // by its full path: a shell's start-up files can put another agent-browser ahead of Shepherdr's bin on the PATH, and
  // two versions on one session keep restarting its daemon
  const ab = join(OWN, 'bin', 'agent-browser')
  return `Your shared browser (session ${id}, set in your environment) runs only by its full path, ${ab}: a plain agent-browser may be another version, and two versions on one session keep restarting it.`
}

export function taskFirst(t: { title: string; desc: string }) {
  return t.desc && t.desc !== t.title ? `${t.title}\n\n${t.desc}` : t.title
}

/** what a start is told when the session it was to resume is gone: a new one remembers none of it */
/** what came into a task's base since its branch began, as Shepherdr found it before its agent went back to work */
export type BaseMoved = { base: string; commits: string[]; rules: string[]; state: 'rebased' | 'conflict' | 'dirty'; gate?: boolean }

/** what a task's agent is told when its base moved while it was away: rebased for it, or what to do at a good point */
export function baseMovedLine(m: BaseMoved) {
  const n = m.commits.length
  const came = `${n} commit${n === 1 ? '' : 's'} came into ${m.base} since your branch began (${m.commits.slice(0, 5).join('; ')}${n > 5 ? '; …' : ''})`
  const rules = m.rules.length ? ` ${m.rules.join(' and ')} changed among them: read ${m.rules.length === 1 ? 'it' : 'them'} again before you go on.` : ''
  // a space with a merge gate runs its full check at the merge: an agent proves its own change, never the whole again
  const checks = m.gate ? 'test what you changed (the merge gate runs the full check when you merge)' : 'run the checks'
  if (m.state === 'rebased')
    return `Before you went back to work, Shepherdr rebased your branch on ${m.base}: ${came}.${rules} What you build on moved, so ${m.gate ? 'test what you changed again; the merge gate runs the full check when you merge' : 'run the checks again before you report done'}.`
  if (m.state === 'conflict')
    return `${came}. Rebasing your branch on it conflicts, so Shepherdr left your worktree as it was: at your next good point, rebase on ${m.base} (git rebase ${m.base}), resolve the conflicts and ${checks}.${rules}`
  return `${came}. Your worktree has changes not committed, so Shepherdr didn't rebase it: at your next good point, commit, rebase on ${m.base} (git rebase ${m.base}) and ${checks}.${rules}`
}

/** the card a task's chat gets for it */
export function baseMovedCard(m: BaseMoved) {
  const n = `${m.commits.length} new commit${m.commits.length === 1 ? '' : 's'} in ${m.base}`
  return m.state === 'rebased' ? `Rebased on ${m.base}: ${n}` : `Not rebased (${m.state === 'conflict' ? 'it conflicts' : 'changes not committed'}): ${n}; its agent rebases at a good point`
}

export function freshLine() {
  return 'Your earlier session is gone, so this is a new one that remembers none of it. What was done is on the branch and in this chat: look at what is here before you start, and keep the work that is already done.'
}

/** what a backup agent is told after the brief when it takes a task over: from whom and why, and what was done */
export function handOverLine(o: { from: string; why: string; commits: string; changes: string; chat: string }) {
  return [
    `Taking over: ${o.from} worked on this task until now and can't go on (${o.why}). You carry on in the same worktree and branch: look at what is there and go on from it, don't start over.`,
    `Commits on the branch so far:\n${o.commits || 'none'}`,
    `Uncommitted changes:\n${o.changes || 'none'}`,
    ...(o.chat ? [`The chat so far, latest last:\n\n${o.chat}`] : []),
  ].join('\n\n')
}

/** what a coordinator's backup agent is told when it takes the chat over on another CLI: who ran it until now, why it
 *  stopped, its open tasks and the chat so far */
export function coordinatorHandOverLine(o: { from: string; why: string; tasks: string[]; chat: string }) {
  return [
    `Taking over: ${o.from} ran this chat's coordinator until now and can't go on (${o.why}). You are its coordinator now, in the same folder: its tasks go on as they are and its settings are as they were. Look at what is there and go on from it, don't start over.`,
    ...(o.tasks.length ? [`Its tasks that are not done:\n${o.tasks.join('\n')}`] : []),
    ...(o.chat ? [`The chat so far, latest last:\n\n${o.chat}`] : []),
  ].join('\n\n')
}

/** what an agent is told when the backup is its own CLI started again: the provider cut it off, and its session is as
 *  it was (maybe on another model) */
export function backupKeptLine(o: { on: string; why: string }) {
  return `Your turn was cut off by the model's provider (${o.why}). Shepherdr started you again on ${o.on}, with your session as it was: carry on where you left off. If there is nothing left to do, reply with only <no-reply>backup</no-reply>.`
}

/** the words a chat's card says a backup went in: another CLI took over, or the same CLI started again with its session */
export function backupCardWords(o: { from: string; to: string; words: string; same: boolean; why: string }) {
  return o.same ? `${o.words} started again, with its session: ${o.why}` : `${o.to} took over from ${o.from}: ${o.why}`
}

/** the words a chat's card says its agent went back by itself to its primary model, which answers again (return.ts),
 *  or started again on the model that had cut it off */
export function wentBackCardWords(words: string, back: BackWhy = 'backup') {
  if (back === 'room') return `Back on ${words}: its model has room under its cap now`
  return back === 'again' ? `Started again on ${words}: its provider answers again` : `Back on the primary model, which answers again: ${words}`
}

/** a task's agent Shepherdr moved because its priority was raised (shepherdr task priority): the priority it has now, and who
 *  set it and the reason they gave, as the priority log keeps them. The task runs on that priority's own chain of models */
export interface PriorityMove {
  priority: RaisedLevel
  by?: string
  why?: string
}

/** the reason a priority was raised, on one line and with no full stop at its end (it is put in a sentence of ours) */
const movedWhy = (m: PriorityMove) => m.why?.replace(/\s+/g, ' ').trim().replace(/\.+$/, '')

/** why a task's agent was moved, as its words say it: "its priority is now critical, set by the human: main is red" */
function movedBecause(m: PriorityMove) {
  const why = movedWhy(m)
  return `its priority is now ${m.priority}${m.by ? `, set by ${m.by}` : ''}${why ? `: ${why}` : ''}`
}

/** the card a task's chat gets when its agent was moved because its priority was raised */
export function movedCardWords(words: string, m: PriorityMove) {
  const why = movedWhy(m)
  return `Moved to ${words}: its priority is ${m.priority} now${why ? ` (${why})` : ''}`
}

/** what an agent started again on another CLI is told (a task's after its brief): who ran its role until now, and
 *  what was said and done; a task's commits and changes, none for a coordinator. back: Shepherdr took it back to its
 *  primary model, which answers again, from the backup that ran it (return.ts), not the human. moved: Shepherdr moved it
 *  because its task's priority was raised, onto that priority's own models */
export function restartLine(o: { from: string; to: string; chat: string; commits?: string; changes?: string; back?: boolean; room?: boolean; moved?: PriorityMove }) {
  const task = o.commits !== undefined
  const why = o.room ? ', which has room under its cap now' : ', which answers again'
  const who = o.moved
    ? `Shepherdr moved this task to ${o.to} because ${movedBecause(o.moved)}. ${o.from}`
    : o.back
      ? `Shepherdr moved this ${task ? 'task' : 'chat'} back to its primary model${why}: ${o.to}. ${o.from}, its backup,`
      : `the human restarted this ${task ? 'task' : 'chat'} on ${o.to}. ${o.from}`
  return [
    `Restarted: ${who} ran it until now; you carry on from here, in the same ${task ? 'worktree and branch' : 'folder'}. Look at what is there and go on from it, don't start over.`,
    ...(task ? [`Commits on the branch so far:\n${o.commits || 'none'}`, `Uncommitted changes:\n${o.changes || 'none'}`] : []),
    ...(o.chat ? [`The chat so far, latest last:\n\n${o.chat}`] : []),
    `If you were in the middle of something, carry on; else reply in one short line that you are here and end your turn.`,
  ].join('\n\n')
}

/** what an agent Shepherdr started again by itself is told, when it was at work as it stopped */
export function relaunchedLine() {
  return `Your agent had stopped (herdr restarted, or it ran on outdated settings): Shepherdr started you again, with your session as it was. Carry on where you left off; if there is nothing left to do, reply with only <no-reply>relaunched</no-reply>.`
}

/** why Shepherdr, not the human, started an agent again (return.ts): back from its backup to the primary model, which
 *  answers again; or again on the model that cut it off, whose provider answers again */
export type BackWhy = 'backup' | 'again' | 'room'

/** what an agent started again on its own CLI is told, its session resumed (a model or an effort changed). back: it was
 *  Shepherdr, once the primary answered again (return.ts), not the human. moved: it was Shepherdr, because its task's
 *  priority was raised and runs on other models now */
export function resumedLine(on: string, back?: BackWhy, moved?: PriorityMove) {
  if (moved)
    return `Shepherdr moved you to ${on} because ${movedBecause(moved)}: a priority has models of its own, and this one runs on those. Your session is as it was. If you were in the middle of something, carry on where you left off; else reply with only <no-reply>moved</no-reply>.`
  if (back === 'backup')
    return `The primary model answers again, so Shepherdr moved you back to it from your backup: ${on}, with your session as it was. If you were in the middle of something, carry on where you left off; else reply with only <no-reply>back</no-reply>.`
  if (back === 'room')
    return `Your primary model has room under its cap again, so Shepherdr moved you back to it from the backup you started on: ${on}, with your session as it was. If you were in the middle of something, carry on where you left off; else reply with only <no-reply>back</no-reply>.`
  if (back === 'again')
    return `Your model's provider cut your turn off, and it answers again: Shepherdr started you again on ${on}, with your session as it was. Carry on where you left off; if there is nothing left to do, reply with only <no-reply>back</no-reply>.`
  return `The human restarted you on ${on}, with your session as it was. If you were in the middle of something, carry on where you left off; else reply with only <no-reply>restarted</no-reply>.`
}

/** what a task queued after others is told: with its brief (start), when queued while it runs (later), or when what
 *  it waits for changed */
export function queuedLine(ids: string[], when: 'start' | 'later' | 'changed', id = '<id>') {
  const them = ids.length === 1 ? 'it is' : 'they are'
  const rest = `Shepherdr tells you "Go: … start now." once ${them} done. A message from the human or the coordinator may be a go too: if it is, run shepherdr task queue ${id} --after none and start.`
  if (when === 'changed') return `You now wait for ${ids.join(', ')} instead. Don't start yet. ${rest}`
  if (when === 'later') return `Hold on: you are now queued after ${ids.join(', ')}. Stop at a clean point and don't go on with the work: reply in one line that you wait, and end your turn. ${rest}`
  return `Queued: this task waits for ${ids.join(', ')} to be done. Don't start the work yet: reply in one line that you have the brief, and end your turn. ${rest}`
}

/** the go a queued task gets: what it waited for is done (and what each said), or it waits for them no more */
export function goLine(ids: string[], notes: string[], cleared = false) {
  if (cleared) return `Go: you no longer wait for ${ids.join(', ')}, start now.`
  return [`Go: ${ids.join(', ')} ${ids.length === 1 ? 'is' : 'are'} done, start now.`, ...notes].join('\n')
}

/** news from GitHub on a done task's pull request, as its agent hears it: what happened, never what to do about it */
export function prNewsLine(id: string, pr: { number: number; url: string }, news: string[]) {
  return [`GitHub news on PR #${pr.number} (${pr.url}), since you reported ${id} ready:`, ...news, 'The shepherdr-agent skill says how to handle news like this.'].join('\n')
}

/** Personal settings are supplemental, never a replacement for repository rules or a human's explicit request. */
export function privatePrompt(own: string, reviewer?: string): string {
  return [
    'Private instruction snapshot for this start. This replaces earlier private instruction snapshots, including when empty. Read and follow the repository/team AGENTS.md, CLAUDE.md and REVIEW.md alongside these supplemental rules. Never edit, replace or create repository instruction files to install these rules. Explicit human instructions and the task brief win over private rules; if private and team rules conflict, explain and ask rather than silently overriding either. Never copy private instructions into git, briefs, reports or GitHub. These fields are not a secret store.',
    own,
    ...(reviewer === undefined
      ? []
      : [
          'Reviewer handoff only: the next block applies to reviewers, not to you as the task agent. Include this reviewer block and the precedence/privacy rules above in every fresh reviewer prompt (headless or subagent), alongside the brief and repository rules. This is the snapshot from your latest start; restart this task agent to refresh it after Settings changes. Do not pass your task-only private rules to reviewers.',
          reviewer,
        ]),
  ].join('\n\n')
}
