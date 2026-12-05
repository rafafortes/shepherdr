// Reads a shepherdr command line: positional words and --options (repeatable ones collect into lists).
import { ROW_MAX, splitFacts, STATUS_MAX, SUMMARY_MAX, TITLE_MAX } from '../../shared/types.ts'
import { ATTACH_MAX } from '../../shared/files.ts'

export interface Parsed {
  words: string[]
  opts: Record<string, string[]>
  flags: Set<string>
}

const FLAGS = new Set([
  'ordinary',
  'other',
  'multi',
  'json',
  // models catalog: bare, so the word after one is never taken for its value
  'free',
  'gone',
  'refresh',
  'project-coordinator',
  'off',
  'help',
  'force',
  'archived',
  'machine',
  'later',
  'save',
  'all',
  'yes',
  'priority',
  // task priority <id> <level> --now: bare, so the word after it is never taken for its value
  'now',
  'apply-waiting',
  'limits',
  'check',
  'failed',
])

export function parseArgs(args: string[]): Parsed {
  const words: string[] = []
  const opts: Record<string, string[]> = {}
  const flags = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      const name = eq > 0 ? a.slice(2, eq) : a.slice(2)
      if (eq > 0) (opts[name] ??= []).push(a.slice(eq + 1))
      else if (FLAGS.has(name) || i + 1 >= args.length || args[i + 1].startsWith('--')) flags.add(name)
      else (opts[name] ??= []).push(args[++i])
    } else words.push(a)
  }
  // --project, from before spaces, is --space
  if (opts.project) opts.space = [...(opts.space ?? []), ...opts.project]
  delete opts.project
  return { words, opts, flags }
}

export const one = (p: Parsed, name: string) => p.opts[name]?.at(-1)

/** a task's --summary and --facts: a facts line written at the summary's end comes apart; a summary past SUMMARY_MAX is
    refused, for its writer to make shorter (like a title past TITLE_MAX) */
export function summaryOpts(p: Parsed, rest: string[] = []): { said?: string; facts?: string } {
  const { said, facts } = splitFacts(one(p, 'summary') ?? rest.join(' '), one(p, 'facts')?.replace(/^\s*Facts:\s*/, ''))
  if (said.length > SUMMARY_MAX)
    throw new Error(
      `That summary is ${said.length} characters: write a shorter one, ${SUMMARY_MAX} at most, in plain words on what changed for the human. PR, commit, checks, review and what is not proven go in --facts "…"; more detail goes in your chat or your proof.`,
    )
  return { said: said || undefined, facts }
}

/** the trigger block, kept whole: it sits inside Settings in the full page, and is a help topic on its own */
const TRIGGERS = `  Triggers: automations and Autopilot's heartbeat (shepherdr set heartbeat.when / heartbeat.on) take the same ones,
  their times in time.zone (Everywhere). Write them from the human's words; show them back in the words Shepherdr
  prints, never as written.
      time rule (--when, heartbeat.when): an iCalendar RRULE (RFC 5545), with DTSTART and EXDATE lines where needed
          FREQ=MINUTELY;INTERVAL=30                       every 30 minutes
          FREQ=MINUTELY;INTERVAL=30;BYHOUR=8,9,…,21;BYDAY=MO,TU,WE,TH,FR    every 30 min, 8:00-22:00, weekdays
          FREQ=WEEKLY;INTERVAL=2;BYDAY=FR;BYHOUR=16;BYMINUTE=0           every other Friday at 16:00
          FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=9;BYMINUTE=0                    the last Friday of the month at 9:00
          DTSTART:20261201T090000 RRULE:FREQ=DAILY;COUNT=10 EXDATE:20261206T090000   from, how many, skip dates
        or once 2026-11-02 9:00, or off. Without DTSTART it counts from 2026-01-01 0:00 (every other week, every 7 min)
      events (--on, heartbeat.on): all news, none, or some split by commas, each with optional filters
          added · ready · failed · needs-you · merged · stalled · main-red · health (heartbeat only)
          space=<name> · branch=<glob, * any> · title=<words in the title>       ready, merged branch=release/*
        an automation hears its own space's news unless a rule names another space=
`

/** the named help topics. `triggers` is the time-rule block inside Settings, also shown on its own. */
export const TOPIC = {
  spaces: `Spaces (a folder on a machine with a name and its own coordinator; each machine has its home space, ~)
  shepherdr space add <path> [--name NAME]       add a git repo folder as a space (its own herdr space); the name
                                                 follows the space rules: lowercase letters, numbers, - and _,
                                                 at most 80 characters, its own on its machine
  shepherdr space set base <branch> --space NAME  new tasks start from and merge into this branch; existing tasks keep theirs
  shepherdr space list [--json]                  this machine's spaces in queue order (the numbered ones first)
  shepherdr set space.priority <1-200> --space NAME
                                                 a space's place in this machine's queue: 1 first, a space with no
                                                 number after all numbered ones. Strict: while the first space has a
                                                 task that can start, no later space starts one — cap its Max tasks to
                                                 leave room. shepherdr unset clears it; shepherdr show lists it
  shepherdr space rename <name> <new-name>       only the name that shows changes (its folder, herdr space and task
                                                 ids stay)
  shepherdr space pause <name>                   hold its new tasks (space.maxTasks 0): they wait, held, no agent
                                                 starts; tasks already running keep going; its row says Paused
  shepherdr space resume <name>                  unset space.maxTasks: its held tasks start by themselves again
  shepherdr space remove <name>                  Shepherdr forgets it (its folder stays); not while its tasks work,
                                                 never the home space
  shepherdr mode <space> regular|autopilot       Autopilot off (regular) or on for a space's coordinator
  shepherdr heartbeat [<space>]                  a coordinator's heartbeat on Autopilot: its trigger in words (when:
                                                 heartbeat.when, the news that wakes it at once: heartbeat.on), when
                                                 last and next, and its HEARTBEAT.md (the standing checklist each
                                                 heartbeat brings)
  shepherdr heartbeat set [<space>] < file       change its HEARTBEAT.md: the whole new text on stdin (empty stops
                                                 the heartbeat); the human edits it in Settings → Autopilot too
  shepherdr heartbeat run [<space>]              wake it once now, with its heartbeat (what Run now does in Settings →
                                                 Autopilot and at the chat's Autopilot pill): one wake per call,
                                                 refused while one is already waking, and only on its own machine
`,
  tasks: `Tasks (coordinators add them; only when the human asks, or on Autopilot)
  shepherdr task add "<title>" --brief "<the brief>" [--space NAME] [--base BRANCH] [--pr N] [--after SHE-12,SHE-13] [--later]
                                                 [--priority[=high|critical] [--why "<reason>"]]
                                                 [--at "tomorrow 9:00" | --in 6h] [--set KEY=VALUE ...] [--agent CLI]
                                                 [--model ID] [--effort LEVEL] [--flags "..."] [--reviewer CLI]
                                                 [--reviewer-model ID] [--reviewer-effort LEVEL]
                                                 the title asked for at most ${ROW_MAX} characters: the thing and the
                                                 change in a few plain words ("Fix login redirect loop"), no
                                                 colon-and-list or "and"; details go in the brief (${TITLE_MAX}
                                                 characters are still accepted);
                                                 its agent starts at once, in its own worktree. Shepherdr ends the
                                                 brief with its Settings block (shepherdr show has the defaults); the
                                                 brief's own words win (skip the review, plan first, ask me before
                                                 merging). --set changes one line of it for this task, marked as set
                                                 by the coordinator: --set review=off, --set review.mustFix=critical,
                                                 --set review.rounds=1, --set merge="ask me first"; --set agent=…,
                                                 model, effort, reviewer, reviewer.model and reviewer.effort are the
                                                 flags below; task.fallback, backup.model and backup.effort are
                                                 its backup agent's; --set reviewer.fallback=pi (with
                                                 reviewer.fallbackModel and reviewer.fallbackEffort) names the
                                                 backup reviewer this task reviews with where its reviewer cannot
                                                 run at all.
                                                 --pr N: the task takes a pull request already open on GitHub, by its number, instead of opening a second one: its worktree
                                                 starts on that branch, ready and pr push there, and its checks and review follow it. Its
                                                 owner, repo and base must match this task's, and no other task may hold it; --pr "" lets go.
                                                 Without --pr nothing changes.
                                                 --later: its agent reads the brief and waits for a go (To do); the go
                                                 is a message to it that says so (task tell).
                                                 --priority alone puts it first in line (task priority, below);
                                                 --priority=high or --priority=critical gives it that priority level
                                                 (normal otherwise; a coordinator only up to coordinator.maxPriority), and
                                                 --why says why: it shows in task show and in the
                                                 brief's Settings block. Where Settings → Models → Priority names models
                                                 for that level, its agent and reviewer run on them (--agent, --reviewer
                                                 and the like still win); a level that names none follows Normal.
                                                 --agent, --model and --effort pick the CLI (claude, codex, pi, …),
                                                 model and effort for this task instead of Settings': only what
                                                 that CLI and model take (shepherdr models), or default.
                                                 --flags passes extra flags to the agent's CLI, as you'd type them
                                                 (--flags="--advisor opus"): only flags that CLI really has, none
                                                 Shepherdr sets itself; "none" means none, empty means Settings'
                                                 (one row per CLI, under Tasks). --set flags=... does the same.
                                                 --reviewer, --reviewer-model and --reviewer-effort pick who reviews
                                                 its change (codex, claude, pi), named in its brief's Review line.
                                                 --after queues it with no agent, worktree or herdr space: its agent
                                                 starts on the brief once those tasks are all done (merged, or nothing
                                                 to merge) and the machine has room; vm-str:SHE-12 is another
                                                 machine's.
                                                 --at ("2026-11-06 09:00", "tomorrow 9:00", "fri 8:15", "today
                                                 18:00", "18:00") or --in ("6h", "90m", "2 days", "1h 30m"), one or
                                                 the other, in the time zone Settings sets (time.zone): the task starts
                                                 by itself then, and until then it waits in Scheduled with no agent,
                                                 its row saying when. At its time it waits for the machine's room as
                                                 any queued task does, and for what it was --after; it takes
                                                 Settings when it starts, not when it was added, and a time that
                                                 passed while Shepherdr was off starts it as soon as it is back,
                                                 saying so. With --later its agent then waits for a go.
                                                 While the machine has no room (its max tasks working, or its load
                                                 or memory over the start limit) a new task waits as Queued and
                                                 starts by itself once there's room, oldest first
  shepherdr task queue <id> --after SHE-12[,SHE-13]
                                                 queue a task after others, or change what it waits for; --after none
                                                 clears it and it goes. A message to a queued task reaches its agent,
                                                 which clears its queue itself if the message is a go
  shepherdr task queue <id> --at "tomorrow 9:00" | --in 6h | --at none
                                                 change when a task that hasn't started starts by itself, or cancel
                                                 it (--at none: it starts now, waiting for the machine's room). Only
                                                 a task that has not started yet can be scheduled
  shepherdr task list [--space NAME] [--json] [--archived]
                                                 archived tasks are left out; --archived lists only them. The JSON gives
                                                 blocks for a task other tasks wait for through --after (how many)
  shepherdr task rate <id> <up|down|clear> [--tag TAG] [--note TEXT]
                                                 what you say of a finished task's work: its rating of the model that
                                                 did it, with tags naming what went well or badly; --tag may repeat
                                                 or name several at once. Settings → Models → Ranking weighs it
  shepherdr task show <id> [--json]              Blocks: how many open tasks wait for it through --after, directly or
                                                 through others (blocks in the JSON), when any do: a task whose failure
                                                 holds others is the one to raise (task priority, below)
  shepherdr task tell <id> "<text>"            from a coordinator, a go to a task that waits (To do, Queued,
                                                 Scheduled) waits too while the machine has no room (Settings → the
                                                 machine), and it says so; Shepherdr hands it over once there's room. Run
                                                 from an agent's own shell, the message says which agent sent it (its
                                                 chat, pane and space or task), and the chat shows it as that agent's,
                                                 never as the human's words
  shepherdr task review-more <id>                only from the task's own coordinator, when the human asks for it, and
                                                 only once the task has used all its Review rounds: exactly one more
                                                 round, ever, and its agent is told to run it. A task's agent never asks
                                                 for one: out of rounds it fixes the last findings and says ready
  shepherdr task stop <id>                       close its agent and herdr space; its work stays (a worktree with
                                                 unsaved or unmerged work is kept); writing to it starts it again
  shepherdr task close <id> [--summary "..."]    a task with nothing to merge: stop its agent, close its herdr space,
                                                 remove its worktree and branch (kept, and said so, when they hold
                                                 unsaved or unmerged work) and mark it Done (summary, at most
                                                 ${SUMMARY_MAX} characters: Nothing to merge)
  shepherdr task close <id> --merged <sha> [--summary "..."]
                                                 a task whose change was merged by hand (a commit you or the human
                                                 made on its base, outside shepherdr merge): <sha> must be on the
                                                 base, or nothing changes; the task is Done (merged), as shepherdr
                                                 merge leaves it. Without --merged, a branch whose tip is in its base
                                                 already (a merge commit or a fast-forward) is recorded as merged
                                                 too; a squash or a cherry-pick cannot be seen that way: name it
  shepherdr task delete <id> [--force]           only when the human plainly asks: stop its agent, close its herdr
                                                 space (and all that runs there), remove its worktree, branch, chat
                                                 and record, so it leaves every list; posts nothing. Refused while it
                                                 holds uncommitted or unmerged work, unless --force. A merged task's
                                                 commits stay on main
  shepherdr task archive <id>                    only when the human asks: out of every list and count, its record,
                                                 chat and summary kept (search and Archived find it); a running
                                                 agent is stopped first. Done tasks archive themselves after
                                                 tasks.archiveAfter (default 7 days; off allowed)
  shepherdr task unarchive <id>                  bring it back into its lists
  shepherdr task start <id> [--agent … --model … --effort …] [--pr N]
                                                 yours alone: start a task that waits now, first in line, past the
                                                 machine's load, pressure and spacing (within its slots), no longer
                                                 waiting for the tasks it was queued after; --agent and the like pick
                                                 its worker for this task alone; --pr N takes an open pull request on its worktree's branch, checked before it starts
  shepherdr task priority <id> [off]             first in line: ahead of the other held tasks and past the machine's
                                                 load, pressure and spacing, within its slots (for a fix of a red main
                                                 or merge gate); off: back in line by its age (on and yes mean the bare
                                                 form). task add --priority marks a new one so
  shepherdr task priority <id> <normal|high|critical> [--why "<reason>"] [--now]
                                                 the task's priority level, normal unless set. A coordinator says why
                                                 (--why is required; the human is never asked), and the change is
                                                 logged with who made it. A coordinator may raise a task only up to
                                                 coordinator.maxPriority (critical unless the human set it lower: Settings
                                                 → Agents): a higher level is refused, and it is for the human to give or
                                                 to lift; lowering is always allowed, and the human is never limited.
                                                 Critical is first in line as well. The level
                                                 picks the models: where Settings → Models → Priority (task.high.agent,
                                                 reviewer.critical.model…) name a chain for it, a task that has not
                                                 started takes that agent and reviewer now (what task add or Start
                                                 with… chose stays). One that has started and is raised onto a chain of
                                                 its own moves its agent to that chain's primary at a safe point: idle,
                                                 nothing running in the background, no question, no review round or
                                                 merge under way, room under the caps (its row says what it waits for);
                                                 its reviewer is the new one from its next review round. A lowering, a
                                                 level that names no chain (it follows Normal) and an agent task add
                                                 chose move nothing. --now moves it at once instead, by a restart: a
                                                 turn in progress is cut, background work in its pane is stopped, and
                                                 another CLI starts a fresh session with the brief, the commits and the
                                                 recent chat; refused, with nothing changed, when its model is full or
                                                 blocked. The answer says what happens. A task's agent never sets one.
                                                 task show says the level, its log and a move that waits; the JSON of
                                                 task list gives priorityLevel for the tasks that are not normal
  shepherdr task park [<id> …] [--yes]           the waiting tasks (queued after others, or held for room) that hold
                                                 an agent and a worktree from before a waiting task got none, and
                                                 which keep theirs (work in them, your words to them, an agent at
                                                 work or asking); --yes parks the rest: other agents' notes go into
                                                 its brief, its agent, herdr space, empty worktree and branch go, and
                                                 each starts fresh on its brief at its turn
  shepherdr task pause <id>                      only when the human asks: interrupt its working agent (as Esc does;
                                                 it stays alive) and put it in To do, as shepherdr todo; its work,
                                                 worktree and chat stay, and any message to it (task tell) goes on
  shepherdr task pin <id>                        only when the human asks: show it in Pinned at the top of its
                                                 tasks (it keeps its status); archiving or deleting it drops the pin
  shepherdr task unpin <id>                      put it back in its own group
  shepherdr line [<space>]                       a space's merge line: what runs now (the merge or train, since when), who
                                                 waits in order, who is still in their pre-flight, and the hold if any;
                                                 with no space, the one this command runs for, else every space with
                                                 something going on
  shepherdr line hold <space> [--for <minutes>] --why "<text>" [--wait <minutes>]
                                                 only the human or a coordinator, never a task's agent: take the line's
                                                 turn so a commit made by hand can be gated and landed with the base not
                                                 moving under it. It waits for the merge or gate in flight, if any, to end
                                                 (meanwhile no merge starts its turn: the next one is its), then holds: no
                                                 gate, train or landing starts, merges asked for queue in order and their
                                                 rows say who holds, until when and why. It returns once the hold is in
                                                 effect and prints the base branch's tip then. --for defaults to 20 minutes,
                                                 at most 60: the hold ends by itself then, so a holder that crashed cannot
                                                 block the line; --wait (default and most: 45 minutes, the gate's limit; this
                                                 command itself gives up after 47) bounds the wait for the merge in flight,
                                                 and ends with no hold left behind, as does a command that is interrupted or
                                                 gives up before the hold took effect. A space whose merges go through a pull
                                                 request has no line to hold
  shepherdr line release <space>                 end the hold now: the next merge in line takes its turn (a line that is not
                                                 held says so, and that is fine)
  shepherdr restart <space|id> [--agent CLI] [--model ID] [--effort LEVEL] [--save]
                                                 only when the human asks: start a space's coordinator or a task's
                                                 agent again on Settings' CLI, model and effort for its role (or
                                                 these: what shepherdr models lists, or default); --save makes them
                                                 the space's Settings too. A working agent is interrupted first. The
                                                 same CLI resumes its session; another takes over with the chat so
                                                 far (a task's: its brief, commits and changes too). Its worktree,
                                                 branch and waiting messages stay; a coordinator's tasks go on.
                                                 A model at its limit or blocked (Settings → Models → Limits & usage) is
                                                 refused before anything stops, with the reason
  shepherdr restart --all                        every coordinator of this machine's spaces whose Settings now say other
                                                 than what its agent runs on, one per space, exactly as a restart
                                                 above (a working one interrupted first); the ones already on it
                                                 are left alone and counted. One space that fails never stops
                                                 the others: one line each, the failures last, and the counts.
                                                 It touches no task's agent (its brief was written when it
                                                 started: shepherdr restart <id> is its own choice) and no
                                                 other machine's space, and says so
`,
  agents: `Task agents
  shepherdr todo <id>                            the brief says to wait for a go: show as To do until one comes
  shepherdr review <id>                          count the review round you are starting (its brief's Review rounds
                                                 at most) and get the reviewer to use this round, the caps choosing
                                                 it from your Reviewer line; when every reviewer is full or out it
                                                 waits, then has you end your turn. Out of rounds it refuses: fix the
                                                 last round's findings and say ready (the human adds a round through
                                                 your coordinator: task review-more)
  shepherdr review <id> --run <prompt-file>      count the round, run its reviewer interactive and read-only in a herdr
                                                  pane beside your agent, wait up to 900 s, print its findings and close
                                                  the pane (one verb for every task CLI; it frees the reviewer too). The
                                                  prompt file names the brief, base and diff command by reference. If a
                                                  pane cannot open, the answer says so and gives the headless line
  shepherdr review <id> --done [--findings <file>]
                                                 the round's headless review has finished: its reviewer is free again
                                                  and the commit the round was counted on is recorded on the task
                                                  (--commit <rev> names another commit of the branch when the round read
                                                  an earlier one); while rounds are left, ready and merge refuse an
                                                  unreviewed final commit (a --run pane already released its reviewer).
                                                  --findings copies the reviewer's output file beside the round's
                                                  prompt: the next round's reviewer checks your fixes against it (a pane
                                                  round keeps its findings itself)
  shepherdr review <id> --done --failed          the round's reviewer errored, was cut off or wrote nothing: its reviewer
                                                  is free again, no commit is recorded, and the round is given back (not
                                                  counted against Review rounds; at most 2 of a task's rounds, then it
                                                  counts). A --run pane round that wrote nothing is given back the same way
  shepherdr ready <id> --summary "<what changed>" [--facts "<PR · commit · checks · review · not proven>"] [--pr N]
                                                 the summary at most ${SUMMARY_MAX} characters, in plain words for the
                                                 human (longer is refused); the facts go in the PR,
                                                 task show and the coordinator's news, not the card; --pr N takes an open pull request (its owner, repo and base must match,
                                                  no other task may hold it), so this task goes on it instead of opening a
                                                  second one; --pr "" lets go;
                                                 Ready to merge (done is its old name); a branch with no changes (an
                                                 answer, research) has nothing to merge and goes straight to Done
  shepherdr pr <id>                              on GitHub: push its branch and open its pull request (a draft until
                                                 ready) or push to the open one; run it again after new commits
  shepherdr checks <id>                          wait for all GitHub's checks on its pull request (up to 9 minutes);
                                                 "after GitHub checks" merges wait for them too
  shepherdr merge <id>                           squash-merge into main (on GitHub through its pull request, as it is:
                                                 rebased only on a conflict with main, waiting only for checks its
                                                 base requires on its own (all of them after GitHub checks), refused
                                                 on ones already failed; then
                                                 main here is pulled), mark merged, then put away
                                                 its agent, herdr space, worktree and branch (keeping unsaved or
                                                 unmerged work); only when the brief or the human says so. It
                                                 answers within two minutes: run it in the foreground and wait
  shepherdr plan <id> --step "..." [--step "..."]
  shepherdr status <id> "<line>" --done <0-100> [--left 5m|1h20m]
                                                 how far along you are, in your own words: the task's status line,
                                                 asked for at most ${ROW_MAX} characters, a few plain words for a
                                                 phone's task row (e.g. "Fixing two failing tests"); a longer one is
                                                 cut at ${STATUS_MAX} characters at a word. It shows the pie and the
                                                 time left (it counts down while you work). Run it at the start, at
                                                 each natural step and at least every 5 minutes; revise --left
                                                 honestly each time and say in the line when it is a revision. A line
                                                 older than 5 minutes reads as older
`,
  chat: `Chat
  shepherdr ask "<question>" --choice "<label>" ... [--desc "<label>=<one line>"] [--other] [--multi] [--ordinary]
      --ordinary: ordinary questions only; never permissions, startup approvals or plans
  shepherdr advise "<question>" [--choice "<label>" ...] [--desc "<label>=<one line>"] [--other] [--multi] [--note "<what the human said they want>"]
                                                 coordinators only: ask the space's advisor (Settings → Agents → Advisor) what
                                                 it recommends, as a question in words or a choice, with the human's wish in
                                                 --note. It returns at once: the answer comes to you as news and shows in
                                                 your chat as a card. It is a recommendation: the human decides, unless they
                                                 told you to follow the advisor. It answers no card, for you or the human
  shepherdr attach <file> [<file> …] [--caption "<one line>"]
                                                 a picture (any kind the chat draws: png, jpg, gif, webp, avif,
                                                 heic, svg …) or a video (mp4, m4v, webm, mov, ogv) the person sees
                                                 in your chat, in place: the file is copied into the chat's own inbox,
                                                 as their own attachments are, and posted as a message of yours (the
                                                 caption above it). Up to ${ATTACH_MAX / 1024 / 1024} MB each; on a machine with
                                                 ffmpeg a big picture becomes a thumbnail and a video gets a still,
                                                 so a phone downloads little.
                                                 With no path it lists the pictures and videos in the folder you
                                                 run it from
  shepherdr alert "<title>" --body "<why now>" [--task <id>]
                                                 with --task: it says what that task needs and opens on its card
`,
  secrets: `Secrets (API keys, tokens, passwords: used by name, never seen or printed)
  shepherdr secret list                          the names you can use here, and where each is kept
  shepherdr secret ask NAME --why "<what for>" [--force]
                                                 a masked box in your chat for the human; end your turn, and a
                                                 <secret name="NAME"> line says it is kept. --force: ask again for one
                                                 kept already (wrong or expired)
  shepherdr secret run NAME [NAME …] -- <command> [its words]
                                                 runs the command with each one in its environment ($NAME),
                                                 masked (********) in what it prints
  shepherdr secret env NAME [NAME …] [--file .env]
                                                 writes NAME=value lines to a file git ignores (readable by you only)
  shepherdr secret set NAME [--machine | --space NAME] < file
  shepherdr secret rm NAME [--machine | --space NAME]
                                                 for the human: keep one (its value on stdin) or remove it, Everywhere
                                                 (none), for this machine or one space; the most specific one wins
`,
  artifacts: `Artifacts (one self-contained HTML file, optional JSON data; checked at phone width, then shown in your chat)
  shepherdr artifact new <file.html> --title "<title>" [--data <file.json>] [--space NAME]
  shepherdr artifact update <id> [<file.html>] [--data <file.json>] [--title "<title>"] [--note "<what changed>"]
                                                 a new version of the same one; --data alone changes only its data
  shepherdr artifact check <file.html> [--data <file.json>]   pictures and errors, without showing it
  shepherdr artifact list [--space NAME] [--json]
  shepherdr artifact show <id>                   its versions and the files of its latest, to edit
  shepherdr artifact rm <id>
`,
  settings: `Settings and automations
  shepherdr show [--space NAME]                the app's few settings (how tasks work, each agent's CLI, model and
                                                 effort, auto-archive, Autopilot's heartbeat in words with its next
                                                 runs, the time zone, this machine's
                                                 limits and numbers now, alerts,
                                                 voice) as they are where it runs (its space, else this machine),
                                                 each with where it comes from, and the lines every brief ends with
  shepherdr models [CLI] [--json] [--check]       each CLI's models and the effort levels each takes, as the CLI says;
                                                  --check on its own warns where the hand-kept fallback table drifts
                                                  from the last stored CLI read (a warning only; nothing for pi,
                                                  opencode or agy)
  shepherdr models rank [--role task|reviewer] [--days N] [--space NAME] [--preset PRESET] [--all] [--by-effort] [--min N] [--json]
                                                 Settings → Models → Ranking: what the finished tasks say of each model,
                                                 with the numbers behind its score; --all leaves no mixed task out,
                                                 --by-effort ranks one row a model and effort, --min N is the sample
                                                 floor, and PRESET is balanced, quality, reliability, efficiency or
                                                 custom
  shepherdr models catalog [--free] [--new DAYS] [--gone] [--tier TIER] [--refresh] [--json]
                                                 every model a CLI lists, with when it was first and last seen (each list is
                                                 read every ten minutes on the main machine): its key, whether it is free and by
                                                 what (its price, or a -free / :free name), its tier (free, local, mid or top:
                                                 models.tiers), the result of its last test (models test), its price and
                                                 context; --free only the free ones, --new DAYS
                                                 only those first seen in the last DAYS days (7 with no number) after their
                                                 CLI's first read, --gone only those gone (by default the models not gone),
                                                 --tier TIER only that tier, --refresh reads the lists first; as JSON it is
                                                 the whole catalog
  shepherdr models plan [--json]                 the model policy's plan for the tasks' chain (Settings → Models →
                                                 Policy): in suggest mode each proposal with its reasons, the chain
                                                 after it, and what applying it writes; the notes; the last applied
                                                 ones. As JSON it is the view
  shepherdr models plan apply <id>               applies a proposal of the plan (its chain, its cap and its list, all
                                                 of it or none); the human's alone, an agent's chat is refused
  shepherdr models plan dismiss <id>             hides a proposal of the plan for 30 days
  shepherdr models plan undo <id>                puts back what applying a proposal replaced, where each value still
                                                 reads as the apply left it
  shepherdr models test [<model>] [--json]       the free models' tests (models.policy.test): with no model, the queue's
                                                 results, the counts and the model under test; with one, its test runs now,
                                                 the human's alone, for a model models.policy.admit names (never a Claude
                                                 Code, an Antigravity or a local model)
  shepherdr profile list [--json]                the saved profiles (named settings of this machine, see Models), which one is in
                                                 force, and the undo point
  shepherdr profile save <name> [--limits] [--force]
                                                 keeps the current models (every role's CLI, model and effort, backups
                                                 included) of Everywhere, this machine and each space as a profile; --limits
                                                 keeps Max tasks and Merge train too; a saved name is replaced with --force
  shepherdr profile show <name>                  what a profile sets, at each level (what it doesn't set is left out)
  shepherdr profile preview <name>               what applying it would change now, and what would hold it back
  shepherdr profile apply <name> [--apply-waiting]
                                                 writes the difference, all of it or nothing (a refused setting stops it, and
                                                 says why); an undo point is kept first. A space added since the save is left
                                                 as it is; a space removed is skipped. --apply-waiting also moves the waiting
                                                 tasks its task or reviewer settings reach (as shepherdr set --apply-waiting)
  shepherdr profile undo [--apply-waiting]       puts back what the last apply changed, where it still reads as the apply left
                                                 it; the last five apply points are kept
  shepherdr profile rename <name> <new-name>     (quote a name with spaces)
  shepherdr profile delete <name>                the saved values go; the undo points that name it stay until used
  shepherdr profile schedule <name> "<rule>" [--waiting]
                                                 applies the profile when the rule comes due, in the time zone of Settings:
                                                 "daily 22:00", "weekdays 8:00", "mon,fri 16:00", "once 2026-11-20 9:00", or an
                                                 RRULE. --waiting also moves the waiting tasks its task and reviewer settings
                                                 reach, as --apply-waiting does. Only this machine runs schedules; one that
                                                 came due while Shepherdr was off applies its latest due time, once, on start
  shepherdr profile schedules                    each profile's schedules, numbered, with their next and last runs
  shepherdr profile schedule-on <name> [<n>]     switch a schedule on or off (<n> from profile schedules; needed when a profile
  shepherdr profile schedule-off <name> [<n>]    has more than one)
  shepherdr profile unschedule <name> [<n>]      removes a schedule; the profile stays
  shepherdr set <key> <value> [--machine | --space NAME] [--apply-waiting]
  shepherdr unset <key> [--machine | --space NAME]
                                                 defaults are set Everywhere (none), for this machine (--machine)
                                                 or one space (--space); the most specific one set wins.
                                                 unset drops that level's own, so the level above it counts again.
                                                 The models of a priority (task.high.agent, reviewer.critical.model…) and
                                                 coordinator.maxPriority are the human's: from a coordinator's or a task's
                                                 agent's shell, set and unset on them are refused.
                                                 Counts and limits take any number in their range.
                                                 models.maxAtOnce is a list, provider=N or model=N, comma-separated:
                                                 "pi.spark=4, claude/claude-opus-5-5=2" (this machine or Everywhere).
                                                 --apply-waiting (task.agent, task.model, task.effort, a reviewer.*
                                                 or a backup key, task.fallback…; a priority's own keys, task.high.model…,
                                                 reach only the waiting tasks of that priority): the waiting tasks it reaches (of
                                                 that space; else of each space of this machine that doesn't set it
                                                 itself) start on what Settings name now, as Start with… gives each
                                                 (a reviewer: their brief names it, and each one's agent hears it at
                                                 its go; started tasks take a reviewer too, from their next round; a
                                                 backup: the waiting tasks with backups of their own take Settings'
                                                 and the rest read them at their turn); running tasks keep what they
                                                 run on. advisor.* is refused: it applies at once already
  shepherdr automation add "<name>" --task "<title>" [--brief "<brief>"] [--when "<time rule>"] [--on "<events>"]
                         [--agent CLI] [--model ID] [--effort LEVEL] [--space NAME] [--set KEY=VALUE …]
                                                 each run adds that task to the space, with a fresh agent; its title is
                                                 asked for at most ${ROW_MAX} characters, as on task add. It runs on its
                                                 time rule, its events, or both (at least one). --set is repeatable:
                                                 review=off, review.rounds=1, merge=… (shepherdr show lists the keys);
                                                 agent/model/effort name its agent instead of the flags above
  shepherdr automation edit "<name>" [--name "<new name>"] [--task …] [--brief …] [--when … | off] [--on … | none]
                         [--agent …] [--set KEY=VALUE …]
                                                 --set replaces the whole set; a bare --set clears it

${TRIGGERS}  shepherdr automation pause|resume|run|remove "<name>" [--space NAME]
                                                 run: add its task now
  shepherdr automation list [--space NAME] [--json] with each one's last run
`,
  setup: `Setup
  shepherdr secret elevenlabs                    store the ElevenLabs key for voice calls (reads it from stdin)
  shepherdr doctor                               check every machine saved in herdr; repair one that is broken (main machine)
  shepherdr status [--json]                      spaces, open tasks, herdr, and done tasks that kept work
                                                 (with a task's id: that task's progress, above)
`,
  triggers: TRIGGERS,
} as const

export type Topic = keyof typeof TOPIC

/** the CLI verbs command() dispatches, including the two aliases and the two gone verbs that point at their replacement.
 *  The single source of truth: the help page, the docs check and the list of own commands an agent may run without a
 *  permission card are pinned to it (test/own-verbs.test.ts, readers/own-commands.ts). */
export const CLI_VERBS = [
  'status',
  'project',
  'space',
  'mode',
  'task',
  'restart',
  'review',
  'ready',
  'done',
  'todo',
  'merge',
  'line',
  'pr',
  'checks',
  'plan',
  'ask',
  'advise',
  'attach',
  'artifact',
  'render',
  'preview',
  'alert',
  'show',
  'profile',
  'models',
  'set',
  'unset',
  'automation',
  'heartbeat',
  'doctor',
  'secret',
] as const

export type Verb = (typeof CLI_VERBS)[number]

/** the help section a verb's `--help` opens */
export const VERB_TOPIC: Record<Verb, Topic> = {
  status: 'setup',
  doctor: 'setup',
  project: 'spaces',
  space: 'spaces',
  mode: 'spaces',
  heartbeat: 'spaces',
  task: 'tasks',
  restart: 'tasks',
  review: 'tasks',
  ready: 'tasks',
  done: 'tasks',
  todo: 'tasks',
  merge: 'tasks',
  line: 'tasks',
  pr: 'tasks',
  checks: 'tasks',
  plan: 'tasks',
  ask: 'chat',
  advise: 'chat',
  attach: 'chat',
  alert: 'chat',
  artifact: 'artifacts',
  render: 'artifacts',
  preview: 'artifacts',
  show: 'settings',
  profile: 'settings',
  models: 'settings',
  set: 'settings',
  unset: 'settings',
  automation: 'settings',
  secret: 'secrets',
}

/** `shepherdr help [topic]`: one section (a verb name finds its section too), the whole page, or the topic list plus the page. */
export function helpTopic(name?: string): string {
  if (!name) return HELP
  if (Object.hasOwn(TOPIC, name)) return TOPIC[name as Topic]
  if (Object.hasOwn(VERB_TOPIC, name)) return TOPIC[VERB_TOPIC[name as Verb]]
  return `No help topic ${name}; try one of: ${Object.keys(TOPIC).join(', ')}.\n\n${HELP}`
}

/** `shepherdr <verb> --help`: that verb's section, or nothing when the switch will refuse the verb. */
export function helpVerb(verb?: string): string | undefined {
  const topic = verb ? VERB_TOPIC[verb as Verb] : undefined
  return topic ? TOPIC[topic] : undefined
}

/** a bare `shepherdr help` is the join of every section: byte for byte the page this replaced. */
export const HELP = `shepherdr: talk to Shepherdr from a terminal (agents use it; so can you)

${[TOPIC.spaces, TOPIC.tasks, TOPIC.agents, TOPIC.chat, TOPIC.secrets, TOPIC.artifacts, TOPIC.settings, TOPIC.setup].join('\n')}`
