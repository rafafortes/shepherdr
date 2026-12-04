# Tasks

- A task is one agent, started at once in its own git worktree and branch from its chosen base (`work/<n>-<slug>`). herdr makes
  the worktree (`herdr worktree create`) from the space's own herdr space (its coordinator's), so the task's herdr
  space nests under it in herdr's sidebar. With no herdr space of the repo open, herdr opens one for it, and Shepherdr closes
  it again with the last task if you never used it. Your own checkout is never touched. A fresh worktree gets a copy
  of the ignored files the repo's `.worktreeinclude` names (`.env` and the like); nothing else runs. A task has no
  settings: its brief is all the agent goes by. The coordinator writes the work and your wishes for it ("wait until I
  say go", "skip the review", "ask me before merging"), and Shepherdr ends every brief with its Settings block,
  one plain line per setting that shapes how the agent works, the source it follows: whether it is reviewed and by whom (the reviewer tags each finding critical, major, minor or trivial; the agent fixes
  those at or above Must fix, `review.mustFix`, major by default, and reviews again, at most Review rounds,
  `review.rounds`, 3 by default; once they are used it fixes the last findings and says ready, and Shepherdr notes in the Facts that
  the last fix was not reviewed again), and whether it merges on its own (by default once its own quick checks pass,
  waiting only for checks GitHub says its base requires), on its own after all of GitHub's checks, or asks you first,
  and the agent, model
  and effort it runs on (only so it knows). A line that differs from Shepherdr's default says who changed it: this
  space's setting, this machine's, yours for every machine, or set by the coordinator for this task (`task add --set
  review.rounds=1 --set merge="ask me first"`). The brief's own words win, so a wish for one task needs no setting
  changed. The task's chat shows the block at the end of its first message, the changed lines picked out. The rest is the agent's judgment, by its
  skills: whether to plan first, how to build and check it, what to fix after a review and what proof to show. Ask for another CLI, model or effort for one task and the coordinator adds
  `--agent`, `--model` or `--effort` to `task add`; for another reviewer, `--reviewer`, `--reviewer-model` or
  `--reviewer-effort`. Tap the task and you are in its agent's chat, where it asks, shows
  artifacts and tells you when it is done; the task's brief shows exactly what its agent got.
- **Access at launch, per CLI.** Every launch says explicitly whether it runs with its CLI's approvals (`ask`) or
  without them (`full`); none leaves the value out for the CLI to guess. Both a task's agent and a space's coordinator
  start with `full` today, so what runs is unchanged. This is what each CLI gets:

  | CLI | Task agent (`full`) | Coordinator (`full`) | With `ask` instead |
  | --- | --- | --- | --- |
  | Claude Code | no bypass flag; a per-launch PreToolUse hook allows this launch's own command path, verb by verb | the same | the same hook; other calls keep Claude's approvals |
  | Codex | `--dangerously-bypass-approvals-and-sandbox` | the same | no bypass; a per-launch `hooks.PermissionRequest` hook allows this launch's own verbs, everything else prompts |
  | pi | no permission system: no flag at all (`--approve` only trusts a task worktree's files) | the same | nothing to change: pi never asks |
  | OpenCode | `--auto`, no session permission rules | the same | no `--auto`; the session's ask rules cover edits, shells, web fetches, outside folders and subagents, with allow rules for this launch's own verbs after them |
  | agy | `--dangerously-skip-permissions` | the same | no skip flag; agy's own prompts apply (its settings have no per-command allow list) |

  The difference is in the CLIs, not a policy Shepherdr chose: Claude keeps its approvals even on `full` because its
  hook allows only the own commands; the other four bypass or ask as a whole. **Open question for you:** should a
  coordinator keep its approvals (`ask`) on every CLI while task agents run `full`, or keep running like task agents?
  Today it differs per CLI only by accident. Nothing here changes until you answer; `ask` is implemented and tested for
  every CLI, so either answer is a launch change. OpenCode is the exception to a one-line switch: its permissions are
  written when its session is created, so a resumed session keeps the rules it started with. See
  [the CLI settings](settings.md).
- Review rounds are the number the human asked for, so no agent reviews for ever, and raising it is the human's alone
  (through the task's coordinator): its agent counts each round (`shepherdr review <id>`) and stops at the brief's Review
  rounds. The same command picks the round's reviewer by the caps (the backup reviewer below): the round's reviewer holds
  a slot of the caps until `shepherdr review <id> --done`. A task that has used them all does not wait for anybody: it
  fixes what the last round found at or above Must fix and says ready, and `shepherdr ready` and `shepherdr merge` take
  that last fix unreviewed (upstream's #1557: ready used to refuse it, which cost a round per fix and left the task in
  Needs you until someone added one). It is never taken silently: Shepherdr puts `review: all 5 rounds used; the last
  fix (abc1234..def5678, 2 files, +3 -1) was not reviewed again` first in the task's Facts (so in the pull request's
  Proof, the merge commit and the ready news, whichever of ready and merge comes first, once), says it on the task's chat
  as a card, and `task show` repeats it as "Not reviewed". Only when the human asks for one does the coordinator give the
  task exactly one more with `shepherdr task review-more <id>`, once, only once they are all used; its agent is woken
  with the round to run, the line goes once that round reviewed the fix, and `task show` records the added round. A
  rebase review and a final commit whose rebase dropped work of its own are not this: they are judged as before, at the
  cap too.
- A review belongs to the commit it reviewed. `shepherdr review <id> --done` records the commit the round was counted
  on — the branch's HEAD then, which is what its reviewer was sent to read, never a fix committed after it — with the round
  and the reviewer, on the task. `--commit <rev>` names another commit of the branch instead (resolved to its full sha);
  `shepherdr task show` then names the last reviewed commit. From the first round on, `shepherdr ready`
  and `shepherdr merge` refuse a final commit no round was recorded on; the refusal names the last reviewed commit and
  what came after it (`git diff <last-reviewed>..HEAD`). No new round is needed when the final commit is one a round was
  recorded on, when its tree is identical to a reviewed tree, when only clean merges of the base came after it, when its
  own change against the moved base is the one a round read (a clean rebase, Shepherdr's own included), or when the brief
  says no review. A conflict resolution that changes the task's own lines (what it adds or takes away), or anything committed since a
  round, needs one, with one exception: a rebase that differs from the reviewed change only where the base moved gets a
  short rebase review of just those lines (`shepherdr review <id>` offers it, the refusal names the lines). That is a value
  the base derives (a hash), or a conflict resolution that keeps both sides of a line the task and the base both changed:
  the base's lines and the task's own, their counts recomputed ("seven groups" that became "eight", a total that grew,
  beside a count the base moved) or their text wrapped again, made of the task's words in their order and the base's and
  nothing new. A rebase review is kept out of the Review rounds (`task show` says "plus 1 rebase review"), so it is
  there when they are spent or one was added. A line of the task's own that the resolution words anew, reorders, adds or
  recounts without a count of the base's beside it, or work of its own that it takes away, is not covered: new work gets
  a normal round, and dropped work is named and must come back first. The match is per file: one conflict there opens it
  for every line the resolution replaced in that file, but words must come from the base line each one pairs with and
  numbers must stay on their own line unless the base moved one beside them. A merge train's riders are held to it too: a
  rider whose head is unreviewed stays out and its own turn refuses it, while it has rounds left; one out of rounds rides with
  its last fix, and its merge commit carries the same line in its Facts.
  Tasks from before these records have none, and are left as they were; so is a task whose agent never counted a round
  (the rule starts with its first). A round after
  the first checks the fixes (upstream's #1557 and #1116): its prompt names the last recorded round's findings, which
  Shepherdr kept in the task's temp folder (`reviewer-<id>-<round>-findings.md`; a pane round writes the file itself, a
  headless one with `shepherdr review <id> --done --findings <file>`), by reference and never pasted, and what changed
  since the last reviewed commit (`git diff <it>..HEAD`). The reviewer says for each earlier finding at or above Must fix
  whether it is fixed, not fixed, or the fix broke something it touches; the whole change is context only, and a new
  problem in code an earlier round already passed is a follow-up, below Must fix, never a must-fix (no fresh hunt). With
  no findings file (an older task, a headless round without `--findings`) the prompt says the earlier findings are not at
  hand. Every reviewer is also told to report only what could plausibly go wrong in the repo as its own people, tools and
  machines use it, most important first: something that needs tampering, a hostile setup or contrived timing is minor at
  most. Both ranges are named in the reviewer prompt and in the round's answer. Out of rounds, the final commit is taken as the last
  fix, unreviewed and said so (above); only the human adds a round. A pane review that errored, or was cut short with
  nothing written, frees its reviewer, records no commit and is given back: it reviewed nothing, so it does not count
  against the Review rounds (`task show` says "1 given back"), and the agent runs `shepherdr review <id>` again. At most
  2 rounds of one task are given back, then such a round counts, so a reviewer that always fails cannot keep a task
  reviewing for ever. A headless round says the same with `shepherdr review <id> --done --failed`. A lease that only
  timed out stays counted, as does a round whose reviewer wrote partial findings. A reviewer's error ends the round only when
  nothing of the reviewer's own work (a new turn, its words, a step) follows it within 45 s: a CLI retries a failed request
  by itself (agy's longest wait between tries was 22 s), and each new error starts the 45 s again. A failed tool call is
  never an error.
  A Claude Code reviewer in a pane is given the task's temp folder to read the earlier round's findings in (`--add-dir`),
  and since Claude Code 2.1.336 a folder its config never trusted stops the start at a screen of its own ("Adding a new
  directory … Is this a directory you created or one you trust?") whose default answer is No. Shepherdr trusts the one
  folder that holds every task's own (`/tmp/shepherdr-task`) in the config that reviewer runs with (the account's own for
  `claude-ceo` and `claude-thamara`) before it starts, once per config; a folder you add through Settings flags stays
  yours to trust. Shepherdr never presses Enter on that screen, since Enter is No: if it comes anyway, the round says so
  in the task's chat at once and is given back. The prompt goes in only once the reviewer's input is ready, and a prompt
  still sitting in its input box after about ten seconds fails the round the same way, instead of waiting out the lease.
  Codex, pi, OpenCode and Antigravity get no such folder and have no such screen.
- Want something noted but not started? Ask for it "for later": the coordinator adds it with `--later`, and its agent
  starts all the same, with "don't start yet, wait for a go" in its brief. It says in one line that it has it and the task shows To do (`shepherdr todo`).
  Tap it and you are in its chat, like any other: say go when you are ready, or say what to change. The agent decides
  from your words.
- "Do this after that" ("then", "once that is merged", "after SHE-12") queues it: the coordinator adds it with
  `--after SHE-12` (`shepherdr task queue <id> --after …` changes or clears it on a task that exists). It has no agent,
  worktree or herdr space while it waits: the task shows under Queued, its line naming what it still waits for
  (`after SHE-12, SHE-13`). Once they are all done (merged, or nothing to merge) and the machine has room, Shepherdr
  makes its worktree from the base as it is then and starts its agent on the brief and the go, and a small card in its
  chat says why it started. Tasks queued by 2.0.27 or earlier got an agent at once: `shepherdr task park` lists those
  and `--yes` puts away the ones that never began, so they wait the same way. A task of another machine is named with its machine first
  (`vm-str:SHE-12`), from the main machine's home space. If one it waits for is stopped or goes wrong, the queued task needs
  you, saying which; it goes back to waiting once that task is going again. Want it started early? Just write to it:
  its agent starts on the brief and your words, decides from them, and clears its queue itself when they are a go (a
  note leaves it queued).
- "Do this tomorrow morning" schedules it: the coordinator adds it with `--at "tomorrow 9:00"` (`"fri 8:15"`,
  `"today 18:00"`, `"2026-11-06 09:00"`, `"18:00"`) or `--in 6h` (`"90m"`, `"2 days"`, `"1h 30m"`), one or the
  other, in the time zone Settings sets (time.zone). Until then it has no agent at all and shows under Scheduled, its
  row saying when it starts (`Starts Tomorrow 9:00`, counting down as you read it); it never reads Needs you while it
  counts down. At its time it starts as any new task does: it takes Settings as they are then (not as they were when it
  was added: the brief's block, the agent and the reviewer are read at the start), waits for the machine's room
  (Settings → the machine, as Queued) and for what it was queued `--after`, and its chat says its time came. Added with
  `--later` too, its agent then reads the brief and waits for a go. A time that passed while Shepherdr was off starts
  it as soon as Shepherdr is back, and says so in its chat. Change or cancel it before it starts with `shepherdr task
  queue <id> --at "tomorrow 7:00"` (`--in 2h`) or `--at none`, which clears the time and starts it now (ask your
  coordinator: a task waiting for its time has no chat yet, so there is nowhere to write in it). A message to it, from
  your coordinator, is the go too: it starts at once, no longer waiting for its time or for the tasks it was queued
  after. Only a task that has not started can be scheduled.
- A task's dot comes from its agent alone: Working, Needs you (it asks, or waits for your reply), Scheduled (it waits
  for a time it starts by itself at, with no agent yet), Queued (it waits for other tasks), To do (it waits for a go, or
  is still starting up; a To do row is its title alone), Ready
  (`shepherdr ready`: finished, waits for you to merge it), Merging (`shepherdr merge` under way: GitHub's checks run,
  a rebase or the merge itself, nothing for you to do) and Done (`shepherdr merge`: Merged, or closed: Nothing to merge). The list and the task's chat always show
  the same. Once started, only the agent puts a task in To do; one that stops for any other reason needs you, except
  while work it started in the background (a reviewer subagent, a shell, a monitor) still runs and will wake it: that
  is still Working (shells alone for up to an hour, since a server it started for you never wakes it and is let go
  after 10 minutes; a shell running a headless reviewer of another CLI, `codex exec` or `claude -p`, counts as a
  subagent), unless its last words ask you something. Each CLI's own shape counts: Claude Code's hooks, session file
  and screen, Antigravity's screen rows, and OpenCode's running subagents (a busy child session in its database, its
  footer where that cannot tell) and background shells, any command its pty daemon still runs for it after the turn.
  A card or question it asked before this turn began does not hold a working task on Needs you;
  one asked in the turn running now does. A task that needs you says why in at most 40 characters (agents are asked for
  30, about what a 360 px phone row gives), never by pasting
  the agent's message and never in a model's words: a standard reason (Plan to approve,
  Asks permission, Signed out, Question for you, Waits for your reply), or the agent's own question cut to fit
  (from its question tool, its choice card, or the last sentence of its last message that asks). The tasks list, the
  card in its space's chat, alerts and coordinator news all say the same; the full message stays in the task's chat.
- A start that never becomes a turn is no silence either: a CLI that exited before its first turn, or a resume whose
  session is gone. Its last words come to the chat as a card, the task shows `Went wrong: …` and needs you instead of
  Working, and Shepherdr leaves it to you rather than starting it again in a loop (`start.ts`). One that was resuming
  a session that is gone starts a new one, with its brief again, and the chat says so. An agent that has not begun its
  turn about ten seconds after its brief was handed over shows its screen as a card: what tells a stuck start from a
  slow one is in [Chats](chat.md).
- A turn cut off by the model's provider (overloaded, at capacity, a rate limit, a dropped connection) is no question
  for you: Shepherdr waits and tells the agent, task or coordinator, to carry on, after 1, 2, 4 and 8 minutes. Meanwhile
  a task stays Working, its line saying why and when (`Provider overloaded · retry in 2m`). Only when the fifth try is
  cut off too does it need you (`Provider overloaded, still after 5 tries`); a coordinator says so in its chat, with an
  alert. Where a backup agent can take the agent over (below: one that can start, or is only waiting for a slot; not one
  that is out, blocked or held out), the first cut is waited out once, for a minute, and the second cut of the same
  model in that chat within 30 minutes hands it over (`Rate limited twice in 30 min`), whatever turn ended well or message
  came between. A wait the provider states that is longer than the minute (OpenCode's `retryAfterMs`, a retry loop's
  `next`, a reset in its words) hands it over at once, and so does a CLI retrying inside its turn once it has gone past
  the minute. The model it left is held out for 15 minutes (or the provider's stated wait, if longer) for every new start
  and every way back on this machine, in every space and role, and only that model: a backup of the same provider
  still takes over. It is no outage and no run-out of the provider's allowance; once the hold is over, the way back asks
  it as it always does. With no backup that can take it over the schedule above is the whole policy. Errors waiting
  can't fix (signed out, out of allowance, a model that isn't there) go in at once to the backup
  agent, a task's or a coordinator's, where one is set (below), and otherwise to you, with the reset the log names in
  its line where it says one (OpenCode's free models' `retryAfterMs` counts too). A failure its log writes a moment
  after the turn ended still counts: Shepherdr looks again for a while. Anything written to the agent
  starts the count again, except that the cuts of the last 30 minutes are kept. Each CLI's log says what cut it off
  (`server/live/retry.ts` decides).
- **First in line.** A coordinator marks a task with `shepherdr task priority <id>` (or adds it with `--priority`), as
  for a fix of a red main or merge gate: it goes ahead of the other held tasks and past the machine's load, pressure
  and spacing, never past its slots, its space's own cap (Settings → Space) or a herdr that doesn't answer; what it is
  queued after still holds it. You start
  one that waits now, from its ⋯ (**Start now**) or `shepherdr task start <id>`: it is first in line and no longer waits
  for the tasks it was queued after or for its time, and starts at once when a slot is free (else at the next free one).
  **Start now with…** picks its worker too, the CLI, model and effort for this task's agent alone (the task's own
  `--agent`, never Settings': its reviewer and backups stay as Settings say), as for one you want on the DGX Spark while
  the others run on a plan. **Start with…** picks its worker and nothing more: it stays in line as it is and starts on
  that worker when its turn comes. Either way the worker you pick wins over the one its agent last ran on, whether that
  agent still waits in its worktree or is gone from it, its worktree too (a stop with no work puts it away; it is made
  again from its branch): it starts again on yours (a new session on another CLI), and only
  your worker's limits count, never the old one's. A plain Start now after Start with… keeps the worker picked, and both
  sheets open on the worker the task will start on: the one picked, else what its agent waits on, else its own or
  Settings'. Both sheets show each CLI's and model's room under Settings → Models → Limits & usage, as the restart
  sheet does ([chat](chat.md)): one that is full, blocked or out can still be picked, and the line below says what then
  happens (a start now takes the first backup with room, or waits first in line). Settings' task agent, model or effort changed in Settings can go to the waiting tasks
  the same way, when you answer yes to its question (or `shepherdr set … --apply-waiting`), and so can the reviewer: a
  waiting task's brief names the new one, and its agent hears it at its turn: see [settings](settings.md).
- **Priority.** Every task has a priority: `normal` (the default), `high` or `critical`. It is not first in line, which
  is queue order alone (the mark above: `shepherdr task priority <id>`, `--priority` and Start now); a priority is how
  much rides on the task. The two meet in one place: a `critical` task is first in line as well, with all that first in
  line means above, and `high` changes no order. A coordinator sets one with
  `shepherdr task priority <id> <normal|high|critical> --why "<reason>"` (the reason is required from a coordinator, never
  asked of you), or adds a task with `--priority=high` or `--priority=critical` and `--why`, up to the highest priority you
  let it set by itself (below); a bare `--priority` is still
  first in line and nothing more (`task priority <id> on` and `yes` mean that bare form too). A task's own agent never
  sets one. Marking and priority stay apart: `task priority <id>
  off` ends the mark and never a level, so a `critical` task stays first in line until its priority is lowered. Each
  change is logged (when, who, from, to, why; the last 20): `shepherdr task show <id>` prints the priority and its log
  (`--json` adds `priorityLevel` and `priorityLog`, and `priorityMove` while an agent's move waits), `shepherdr task list
  --json` gives `priorityLevel` for the tasks that are not `normal` (and `priorityMove` for one whose agent's move waits),
  and the brief's Settings block says it in one line, with who set it and why. A `normal` task stores
  nothing, so a task from before reads as normal, and so does a level this release does not know.
  - **On the screen.** A task above normal has a small mark on its row, **High** or **Critical** (the word is on it, so
    colour never says it alone; a normal task's row is as it was), and its header line says it after the task's id
    (`HP-201 · Critical priority`), in the chat's header, in a split pane and on a phone. Where its agent has not moved
    onto the new priority's models yet, the row says where it moves and what that waits for, in the words above. The
    Queue (Settings → Models → Queue) marks the same level on every kind of row it lists: held for room, queued after
    other tasks, scheduled, waiting for a go and merges waiting.
  - **Priority… in the task's ⋯** (its row's and its chat's, for a task that is not Done) opens a dialog that says the
    priority it has now, what a raise left waiting and the log of its changes (when, who, from and to, why: the last
    five), then offers Normal, High and Critical, each with what it means, and a reason, which is optional for you and
    goes in the log and the brief. Where the choice would move an agent that has started onto the models of the
    priority, it says where to, what the move waits for and, under **Move it now**, what moving it at once costs (a
    working turn cut short, a fresh session on another CLI, background work stopped): the switch is **off** by default,
    and the same priority again is offered only to take a move that waits. **Set priority** is the command with you as
    its author, never held to `coordinator.maxPriority`, and answers in the command's own words; a move the caps, a
    blocked CLI or a missing install refuse is said as the command says it, with nothing changed, and the dialog stays.
- **Models kept for a priority.** A model can be kept for `high` or `critical` (Settings → Models → Priority, or
  `models.minPriority`): a task below that level skips it to its next backup and, when every model of its chain is kept,
  waits held as *blocked*, its row saying `Haiku 5.5 is kept for high priority and above`. Raise the task to start it on the
  kept model; a human's Start with… picks it anyway, with a warning. [Settings](settings.md#models-kept-for-a-priority) has
  the rule.
- **Models by priority.** A priority picks the models: Settings → Models → Priority ([settings](settings.md#models-by-priority)) names, for
  `high` and `critical`, a whole chain for the tasks' agents and another for their reviewers (a primary and up to ten
  backups each), or say **Same as Normal**, which is every level's default and changes nothing: a task of that priority
  runs exactly as a `normal` one does, backups included. A level that names a chain has its own backups and never borrows
  Normal's. What `task add` or **Start with…** chose for one task (`--agent`, `--model`, `--effort`, `--reviewer`,
  `--set`) wins over its priority's models, which win over Settings'. The choice, the model lists, the caps
  (`models.maxAtOnce`), the quota switch and the way back after an outage treat a priority's models like any other: a
  task whose priority has a chain goes back to *that* chain's primary, not to Normal's.
  - A task added at a priority starts on that priority's models. Changing the priority of a task that **has not started**
    (held, queued, scheduled or To do) picks its agent and reviewer again, unless `task add` or **Start with…** chose
    them: its brief's Agent, Reviewer and Priority lines are written again, a task added for a time reads all of it when
    it starts, and the command says what it will run on. Changing the priority of a task that **has started** gives its
    reviewer from its next review round, and moves its agent only for a **raise** (to a higher priority than before) onto a
    priority that has a chain of its own, when its agent is not its own choice (`task add --agent`) and does not run on that
    chain's primary already. A lowering, a priority that follows Normal and a task whose agent `task add` chose move
    nothing; the command says so, and why.
  - **A raise moves a running agent at a safe point.** The task gets a mark that survives a restart of Shepherdr, and every
    ten seconds Shepherdr looks at it: the agent moves when it is between turns with nothing running in the background (seen
    for Claude Code, Antigravity and OpenCode; pi and Codex say nothing of it), no try of its own due and nothing asked of
    you, the task is not in a review round or on its way into main, the target's CLI is installed on this machine and has
    the model and effort Settings name, and the target has room under the caps (the model lists, `models.maxAtOnce`, the
    quota switch, an outage). Until then the task stays where it is and says why and that it will
    move, on its row (`task list`, `task show`: "Moves to Claude Code (Opus 5.5, high), its critical priority's models, once
    it is idle: its turn is running."). A move that can only fail, a CLI that is not installed here or a model or effort it
    does not have, waits the same way, once and in words ("pi isn't installed on this machine"), and is neither tried nor
    logged again every ten seconds until Settings or the machine change. The target is the priority's primary as Settings name it when the move happens, with
    its model and effort (Normal's effort never fills in for one the priority leaves at default). The move is a restart of
    the agent: the same CLI resumes its session on the new model and effort; another CLI starts a fresh session with the
    brief, the branch's commits and the recent chat. Either way the agent is told, in a hidden line, that it was moved because
    its priority is now `high` or `critical` and why, its chat gets a card, and the priority's own backups are the ones a
    later cut-off takes. The mark goes when the agent has moved, the priority changes again (a second raise points it at the
    new priority, anything else takes it off), the task is done or its agent already runs there.
  - **`--now` moves it at once.** `shepherdr task priority <id> <level> --now` is the same restart straight away, and it
    costs what a restart costs: a turn in progress is cut, background work in the task's pane is stopped, and a move to
    another CLI starts a fresh session. It is refused, with nothing changed, when the target is full or blocked under the
    caps or not installed, and the answer says what it cost. A task that is paused, or stopped after its raise, is not restarted by it (a
    restart would end that): it stays marked and moves at a safe point. The same priority again with `--now` takes a move
    that is waiting at once.
  - A change to a priority's own Settings reaches only the waiting tasks of that priority (`--apply-waiting`, or yes to
    the question), as a change to Normal's reaches the waiting tasks that read Normal's chain.
- **What a coordinator may do about priority, and what it sees.** A coordinator raises a task's priority on its own
  judgement, up to a limit that is yours: `coordinator.maxPriority` (Settings → Agents → Coordinators, [settings](settings.md);
  `critical` unless you set it lower, at Everywhere, a machine or a space). Above it, `shepherdr task priority <id> <level>`
  and `task add --priority=<level>` are refused in code, before anything changes or is sent on to another machine, with
  words that say what the limit is and that you can set the priority yourself or raise the limit. Lowering is always
  allowed (to any level below the task's own), `normal` always is, and the bare `--priority` (first in line) has no limit.
  You are never limited, from a terminal or the app. Choosing the models is yours as well: `shepherdr set` and `unset` on a priority's model keys
  or on `coordinator.maxPriority` are refused for a coordinator and for a task's agent; every other setting a coordinator
  could set before, it still can. To judge a raise it reads how much waits behind a task: `shepherdr task show <id>` prints
  `Blocks: N tasks wait for it through --after, directly or through others` (`--json` and `task list --json` give
  `blocks`), counting the open tasks (not done, stopped or archived) on this machine that wait for it through `--after`
  once each, and leaving the line and the key out when none does.
- **The order between spaces.** When tasks of different spaces wait for the machine's room, or for a free reviewer, they
  stand in one queue. The first in line (above) goes first; then the space's `space.priority` (Settings → Models → Limits & usage →
  Spaces, `space.priority`, a whole number set at one space only: 1 first, spaces with no number after all numbered
  ones, ties by age); then how long they waited. With no priority set, that is today's order by age. The order is
  **strict**: while the first space has a task that can start, no later space starts one. Give the first space a
  `space.maxTasks` cap to leave room — for example `shepherdr set space.priority 1 --space lyvora-app` and
  `shepherdr set space.maxTasks 2 --space lyvora-app`: once two of its tasks work, the other spaces start theirs. A
  first space at its own cap or with its model full does not hold the others back, their tasks are passed over in the
  same way. This order never stops a running task, does not pass the machine's limits, and leaves `--after` chains,
  the merge train and each space's cap as they were. A coordinator never changes it; it is the human's setting.
  **It holds for every start Shepherdr makes by itself**, not only among the tasks already held: a task added while the
  machine has room at that moment, one whose `--after` tasks just finished, one whose time came, one that got a go,
  joins the line instead of passing the tasks already in it — held as `Waiting for its turn` when a task ahead of it
  could start — and `release()` starts it at its turn. Nor does a start go inside `machine.startEvery` of the last one:
  five tasks freed by one merge start one at a time, in the line's order, that spacing apart. Only two things pass the
  line: a task marked first in line (`shepherdr task priority`), and a task whose turn waits for nothing — a task ahead
  held for its own space's cap or its own model is stepped over. With nothing set, this is still a change from before:
  a new task no longer passes older held ones, which is what oldest first always said here.
- **Held for room.** A task waits for room as Queued, with no agent yet, and its row says why: `Waiting for a free slot`
  (the machine's slots are all taken), `Waiting for the machine` (its load, pressure or memory, or a herdr that doesn't
  answer), `Waiting for a free slot of <space>` (that space's own cap, Settings → Space, `space.maxTasks`, is full),
  `Waiting: every model ran out`, `Waiting: cut-off tasks go back to work first`, `Waiting for its turn` (a task ahead of
  it in the line could start, and the row adds what is ahead), or `Waiting for the gap between starts` (nothing is ahead
  of it: the `machine.startEvery` spacing after the last start has not passed). Three more, for a limit set to 0 (see
  [settings](settings.md)): `This machine is set to 0 tasks` (`machine.maxTasks` 0: this machine starts no
  task), `<space> is set to 0 tasks` (`space.maxTasks` 0 for that space), and `Blocked: every model it may use is 0 allowed`
  (every model of the task's chain is blocked by a `models.maxAtOnce` 0: it starts once a limit changes, never by waiting).
  A task held for its space's cap is
  passed over: a task of another space with room starts past it in the same pass, and the space's held tasks start in
  turn (first in line, then space priority, then oldest) as its own tasks end and free a slot. A task's line names
  what is truly ahead of it: how many tasks that could start, and in which spaces (`Waiting for a free slot · 4 ahead,
  of lyvora-app and lyvora-site`), counting only the ones that could start — a task stepped over for its own cap or
  model is named by nothing — and nothing at all when its turn is next. A task of a later space held with room on the
  machine is `Waiting for its turn`, and the same words say what is ahead of it. The machine's limit still comes first, so a
  space's cap never lets more tasks work than the machine has slots.
  - **A model's cap.** A task whose agent would run on a model at its most-at-once cap (`models.maxAtOnce`, one provider
    such as `pi.spark`, or one model key) reads `Waiting for a free slot of pi · spark (4 of 4 at once)`, naming the entry that is
    full. The order of the reasons is the machine's slots, the machine's load, the space's own models and cut-off tasks,
    the space's cap, the model's, and last the task's turn in the line: the row names the first one that holds it. A task held for its model is
    passed over like a held space's: the tasks on other models start in the same pass, and its held tasks start in turn as
    the model frees up. A first in line does not pass it. What counts toward a model, and what does not, is in
    [settings](settings.md).
  - **A parked agent.** A message to a task whose agent was parked (idle for `agents.idleClose`, [settings](settings.md#idle-agents))
    starts it again on its session. When its model is at its cap that moment, the task is Queued, not Working
    (`Waiting for a free slot of its model: opus 1/1`), with its words kept in order; it counts as no run of the model and
    no slot of its space, so it never keeps another task off. It starts by itself once the model has room, never past the
    cap, the tasks that wait longest first, and the words go in as it starts. What waits for a task that is done, archived
    or deleted is dropped.
  - **A blocked model.** A model at 0 (`models.maxAtOnce`, `pi.spark=0`) is blocked: nothing starts on it. A task whose chain has
    another model with room starts there (`Started on Codex: pi · spark is blocked (0 allowed)` in its chat). A task whose every model
    is blocked is held with `waiting: every model it may use is blocked (0 allowed): change its agent or a limit`, and it is not
    waited for: release starts it only once a limit changes. A task whose chain has full models as well waits for those only.
  - **A model off the available list.** A model its CLI's list of available models leaves out (`claude.models`, `codex.models`,
    `pi.models`, `opencode.models`, `agy.models`; [settings](settings.md#available-models)) is blocked like a model at 0: a task
    whose chain has an available model starts there (`Started on Codex: claude/claude-haiku-5-5 is not on the available models
    list` in its chat), and one whose every model is blocked or off the list is held with `waiting: every model it may use is not
    on the available models list: change its agent or the available models` (its row: `Blocked: every model it may use is not on
    the available models list`), and starts once the list takes the model in. A run already working on it is never stopped.
    A CLI whose list is `none` offers no model at all, its own default included: every entry on it is skipped the same way
    (`Started on Codex: claude offers no model (its available models list is none)`), and a task whose every entry is on such
    a CLI is held with `Blocked: every model it may use is on a CLI that offers no model`.
  - **Its chain.** A task whose primary is at its cap starts on its first backup with room, not held (`Started on Codex: pi · spark
    is at its limit (1 of 1 at once)` in its chat). Held only when every harness of its chain is full or out, and its row names
    each one, short: `Waiting: pi · spark 1/1 · codex out` (its row's title, and its card and replies, say it in full: `Codex (default) (out until 17:00)`), ending
    `every model it may use is full or out`. A cut-off task's takeover skips the full backups the same way and, with none with
    room, waits (`Waiting: …`) until one frees. Its way back to the primary is in [settings](settings.md) (the caps and the chain).
  - **Before a run-out, by the quota switch.** A backup takes over after an error, a cap or a run-out, and now also before the
    quota is used up: where a space sets `quota.switchAt` (off by default), a new start skips an entry whose provider has a
    usable reading with a window at or past it (`Started on Codex: claude is at its quota switch point (5 h window at 86%,
    switch at 80%) until Today 14:00` in its chat). With no entry left it starts on the first one anyway, or, where
    `quota.switchLast` says wait for the refill, is held (`Waiting: pi · opencode-go at 142% (Week, switch 80%)`, ending
    `every model it may use is full, out or at its quota switch point`) until a window refills or a fresher reading is
    under it. Running agents are never touched, and the way back never returns to a provider at its switch point.
    [Quota switch](settings.md#quota-switch) has the readings that count and the rules.
- A space may have a **merge gate** (Settings → How tasks work → Merge gate, `merge.gate`, off by default; a task's own
  `--set merge.gate=…` wins): a command run in the task's worktree after its rebase and before its change goes into its
  base — the merge made here and the merge of its pull request alike —, with `SHEPHERDR_TASK` and `SHEPHERDR_BASE` set.
  Exit 0 lets it in, and the last line it printed goes into the merge commit (for a squash on GitHub, the body of that
  commit); anything else, or 45 minutes without an end, refuses the merge with the end of its output, the base stays as
  it was and the task is Ready again. It is where a change's full check happens: a task proves its own change with the
  quick pre-ready run before `shepherdr ready` ([develop](develop.md)), so a space that wants the whole check on every
  merge sets the gate to the check itself, below.
  Merges into one repo go one at a time, so the others wait while it runs; a `shepherdr merge` that asks meanwhile hears
  that the gate still runs. If the base moved anyway while it ran, the branch is rebased on it and the gate runs again
  (three times at most). It is never a git hook: a hook that refuses an update leaves what it would write in the space's
  checkout. The gate runs detached, its words and exit code in files of their own, so a restart of Shepherdr (an update) leaves it running: the Shepherdr that comes back goes on from it and
  merges once it passes, whether or not merges wait in line behind it and the space takes trains. A lone merge's run is
  taken up by that merge alone (the merges behind it wait their turn, none is stacked over it); a train's run, whose
  record names its members, by the train of exactly those members, so a merge that joined the line after the train formed
  waits for the turn after it. A train's run is in its head's worktree, detached at the stack, and nothing writes there
  while it goes on: the merge that takes it up waits for it, and the branch is checked out again only once it ended. Only a
  run that can no longer be taken up is ended (`stopped` in the ledger, its minutes
  lost, the server's log saying `cannot go on` and why): its base moved while the server was down, a member left the line,
  cannot ride any more or changed, the train's size shrank, the branch changed, or its worktree is no longer as the run left
  it (on its branch, at another commit, or with a change the run did not make: then it is ended before anything else
  writes there); the merge then gates again as it
  would have without the run. A run an older Shepherdr started is kept for a lone merge. It has a limit of its own inside the command (45 minutes, under `timeout` where that binary
  exists, exiting 124), so it ends even if Shepherdr never comes back; it is also stopped when a newer run replaces it
  (a stale run must never go on in the worktree) or when its task is closed, stopped, archived or deleted. On startup a
  gate past its limit, or one whose task is gone or no longer waits for it, is stopped too; a young gate of a task that
  still wants it survives and is found again. A merge that only waited in line takes its place in line again by itself,
  in the order it had, and its agent hears how it went. A merge a restart cut short with nothing left of it (a gate that
  was stopped, or the merge itself halfway) is back at its turn, its row reading `Merge gate interrupted by a restart:
  run shepherdr merge again` and its agent told so. **Every gate run keeps its log** (`gates/` in Shepherdr's home,
  `~/.shepherdr/gates/` by default): the run's words are in `<space>.<task>-<start>-<random>.log` and stay there however
  the run ends (passed, refused, stopped, a train's half or a lone gate), so a refusal can be read in full later, not only
  its last 20 lines. The refusal a task is told ends its output with `Its full log is kept at <path>`, and the server's
  log line for a refused train names the file too (`refused (exit 1; log <file>)`). The whole log is also in the web
  app: a task's side panel has a **Merge log** tab (Terminal, Files, Diff, Pull request, Merge log, Browser, Artifacts
  on a desktop; the same items from the task header's ⋯ as a full-screen sheet on a phone). It shows the output of the
  run going on, or the finished log of the newest run of the task, in plain text, read only: the tail follows while the
  run goes on, a jump back to the end, older lines loaded on demand, never more than the newest 100 lines at a time. A
  log whose file is gone is said to be gone, not shown as empty; and the line for the run that would land (`Going in
  with <train>'s merge train`, `Refused by the …`) links straight to it. Each run also adds one JSON line to
  `gates/ledger.jsonl` beside the logs, written once when its outcome is known: `started` and `ended` (ISO, UTC),
  `kind` (`gate`, or `preflight` for a pre-flight run, below), `space`, `task` (the head, for a train), `members` (the merges a train's run gated, in line order), `head` (the commit
  it ran on), `base` (the base it ran on), `seconds`, `code` (its exit code; null when it ended with none), `end` (`passed`,
  `refused`, `moved` for a pass whose base had moved meanwhile, `stopped` for a restart, a kill or a task that went away,
  `not-started`), `log` (the file's name) and `last` (the gate's last non-empty line, at most 200 characters, without
  control characters; for a `stopped` run whose shell died with no exit code, the line says how it ended: `its shell was
  killed by SIGKILL with no exit code, 311 ms after it started`, or `exited with status 2` (what a shell that cannot
  fork leaves), and the server's log says the same in a line `gate run <file>: …`). It holds ids, commits, numbers and that one line, never anything of Shepherdr's own secrets. Both
  are bounded: each space keeps its newest 200 logs (older ones are removed when a run is written; only files named as a
  gate log, with that space's name, are ever removed, never the ledger, a run that is still going, or anything else in the
  folder), and the ledger is rotated to `ledger.jsonl.1` (the older rotation going) when it passes about a megabyte. A
  gate that runs on another machine's link keeps its words here too. A gate set on a space whose merges go through a pull request runs on
  the pull request's path too: the branch is first brought onto GitHub's base (`origin/<base>`, rebased whenever it moved,
  not only on a conflict, so that what the gate checks is what will land), the gate runs on that very commit before
  anything is pushed, and the pull request merges only while its head is still that commit and GitHub's base is still the
  one it ran on, as far as a fetch just before the merge can tell (GitHub itself pins only the head). A merge that comes
  back for GitHub's checks gates again on its next `shepherdr merge`: the gate is on every one of them. A base that moved
  while it ran: the branch is rebased and the gate runs again (three times at most, then `main kept moving while …
  nothing was merged`); a base that moved after it ran, while GitHub's checks were read, no
  merge at all — the next `shepherdr merge` gates the branch on the new base. GitHub's own checks, where a repository has
  them, are read as before: the gate is one more condition, never a replacement.
  The gate that costs nothing while the base did not move is the check itself: a space turns it on with `shepherdr set merge.gate
  "bash scripts/check-local.sh --reuse" --space <name>` ([develop](develop.md) has how `--reuse` answers and what it
  keeps). It replies at once when that exact tree already passed the full check in any worktree of the repo, and runs
  the full check when it did not: nothing has passed on that tree yet — a task's own pre-ready run is the quick one and
  is never kept as a tree's verdict ([develop](develop.md)) — or the branch was rebased onto a base that moved, so what
  will land is checked before it lands. The first merge of a tree therefore pays one full run, and a merge retried on the
  same tree pays nothing. A merge train runs its gate on the top of its stack, a tree no single run recorded, so a train
  always pays one full run.
- A space with a merge gate may also set a **merge pre-flight** (Settings → How tasks work → Merge pre-flight,
  `merge.preflight`, off by default; a task's own `--set merge.preflight=…` wins): a cheap command (seconds to a minute)
  that says whether a change can possibly pass the gate, such as a lint or a static check, for a gate that is a full
  check of minutes. It never replaces the gate: only a gate run lets anything land, and a pre-flight without a gate does
  nothing. It gets the environment a gate gets (`SHEPHERDR_TASK`, `SHEPHERDR_BASE`) plus `SHEPHERDR_PREFLIGHT=1`, runs
  detached like the gate (its words and exit code in files of their own, its whole process group killed at the limit),
  has a limit of its own (5 minutes: a timeout is a failure that says so), and is never under the line's one-at-a-time
  rule. It runs at two moments:
  **When a merge is asked for**, whether by `shepherdr merge` or by the agent's own merge when it reports ready, once per
  request: in the task's worktree on its branch as it is (nothing is committed or rebased for it), before the merge takes
  its place in line. A failure refuses the merge at once, in the shape of a gate refusal: the task is told with the
  command, its exit code (or that it didn't finish in time), the last lines of its output and where the full log is, that
  nothing was merged and that it keeps no place in line, its row reads `Refused by the pre-flight: <last line>` and the
  task is Ready again; a pass lets the merge queue as it always did, so a faulty change learns in seconds instead of
  after its turn (it holds nobody up while it runs: a merge asked for later and through its pre-flight first takes its
  place first). Asked again while it runs, the same request is waited for, never a second run; asking again after a
  refusal runs it again. A merge resumed after a restart does not run it again (it took its place only after a pass); one
  a restart cut short in its pre-flight left no place, so its agent is told, as for any cut-short merge, to run
  `shepherdr merge` again, which looks again, and the head's worktree, if a train's probe left it detached, is back on
  its branch.
  **When a merge train forms** (a fresh one: its head carries no mark of a refused train; a group being searched by halves
  is that search's): the stack is run once at its top, in the head's worktree detached there like the gate and the
  branch restored after. If it passes, the gate runs on it as it always did. If it fails, the first car whose prefix of
  the stack fails is found by binary search over the prefixes (each probe is one pre-flight at that prefix's commit; a
  prefix already run is not run again), taken out of the train and marked to go alone (its own gate, at its turn, tells it),
  the cars after it are stacked again without it and the top is tried again, until it passes or fewer than two cars are
  left; then the head goes alone, as it does when it is itself the car that fails. A failure only the whole stack has is
  the last car's: its prefix is the first to fail, so it goes alone and the rest go on. The runs of one train turn are
  bounded at 12 (the stack's own and the probes): when they are spent the head goes alone and the turn's gate decides, and
  the next turn has its own twelve. Marks are put on cars only once the search that found them has ended, so a restart
  leaves nobody marked; every decision is one `shepherdr: ` line of the server's log naming the pre-flight's log.
  Every pre-flight run keeps its log in `gates/` (named `<space>.<task>-<start>-<random>.pre.log`, newest 200 kept per
  space, apart from the gate logs' 200, so a cheap check never pushes a gate's log out) and writes one line in
  `gates/ledger.jsonl` with `kind` `preflight` (the gate's lines say `gate`, and are otherwise as they were): `members`
  names the cars of the stack a train's run looked at, and the line's `end` is `passed`, `refused` (a timeout too, code
  124), or `stopped` (a restart, a kill or its task going away while it ran).
- A space with a merge gate may also take **merge trains** (Settings → How tasks work → Merge train, `merge.train`: off
  by default, or 2 to 8, the most merges one train takes, the head included). When several merges wait in line here,
  the first one in line runs the gate once for them all: their changes are stacked on main, one on top of the other,
  and the gate runs once on the top of that stack, in the head task's worktree (detached there, so no task's branch
  changes). If it passes, each merge goes in as its own commit, with its task's words and the gate's last line, and the
  line `Merge train: A, B, C (one merge gate run)`. The riders are the next tasks in line with the same gate, whose agent
  is at rest and has read its messages. One whose change conflicts with the ones before it, or adds nothing to them,
  keeps its place and goes in on its own turn, as usual. Only merges made here take part: a space whose merges go
  through a pull request takes no train, and the server's log says so (`… merges through a pull request, and a merge
  train is for merges made here`).
  If the gate refuses the train, nothing of it lands, and the fault is searched by halves rather than by sending every
  member to a gate of its own. The members that rode are marked as one group, suspect, and in the same turn the first
  half of them (the smaller half, at least the head) goes on a gate run of its own, as a smaller train; the rest wait in
  line, unproven. A half that passes lands, as a train does, and the half beside it is known to hold the fault (or an
  interaction): it is split before its next gate, never gated whole again. A half that is refused is halved the same way,
  down to the head alone, which goes on to its own gate and is the one told of the refusal, with the gate's lines; the
  members that were left out unproven go in together on one gate run of their own, and are searched the same way if that
  is refused. So the members that are fine still go in together, a single fault is found in about log2(n) refused runs,
  and a train of two or three costs what sending each to its own gate did (for one fault, never more gate runs than
  before, and clearly fewer from five members up: eight members with one fault cost five or six runs, not nine). Two
  faults, or a fault that only shows in combination, cost more than one fault, as they must; a fault that only a long
  stack has, with every half passing on its own, ends with everything landed and nobody refused. Only the task whose
  change fails alone is told: the riders of a refused train hear nothing of it. A member rides only with its own group,
  in its own state (suspect or unproven), until its own gate passed or refused it alone, so a faulty change cannot spoil
  train after train; other tasks in line keep their place and ride with each other as usual. The marks are kept in
  `tasks.json` before the next gate run starts, so a restart finds the same halves, re-attaches to a half's gate run
  that was still going, and no member goes in without a gate run that passed on exactly the stack that lands; a task
  marked by an older version as going alone still goes alone once. If main moves while a train's gate runs, the head goes
  alone and the riders wait in line as before, with the marks they had. The server's log names each train decision and
  why a waiting merge was left out, one `shepherdr: ` line each (`server.log` in the server's run folder: the herdr plugin's state
  folder, or `run/` in Shepherdr's home, `~/.shepherdr` by default); a turn with nobody else in line says nothing.
- **Holding the line for a merge made by hand.** A commit made outside Shepherdr (the human's, or a coordinator's with their
  OK) moves the base under a gate that runs, which throws that run away, and a by-hand merge has no turn in line. The human
  or a coordinator, never a task's agent, takes one space's turn with `shepherdr line hold <space> [--for <minutes>] --why
  "<text>"`: it waits until the merge or gate of that repo that is in flight, if any, has ended (and meanwhile already keeps
  the next turn from starting: the request itself reserves it, so nothing slips in ahead of it; `--wait <minutes>`, by
  default and at most the gate's limit (45 minutes: the command itself gives up after 47, and a longer `--wait` is refused
  with that said), bounds that wait and then ends the command with a clear message and no hold left behind; the command
  really waits those 47 minutes however silent the connection is: Bun's own five-minute idle timer is off for the call,
  and a call that is ever cut sooner says how long it lasted, never the wait it was given), then
  holds the line and prints the base branch's tip at that moment. While it holds, no merge of that repo starts its turn (no
  gate, no train, no landing): merges asked for meanwhile queue and keep their order, and their rows read `Merge line held by
  <who> until <time>: <why>` (`about to be held by …` while the hold still waits for the merge in flight). `--for` is the
  minutes it lasts, 20 unless said and at most 60: the hold ends by itself then, so a holder that crashed cannot block the
  line. `shepherdr line release <space>` ends it at once and the next merge in line takes its turn (a line that is not held
  says so and exits 0; releasing a hold that still waits cancels it). `shepherdr line [<space>]` shows the line: the merge or
  train that runs now and since when, who waits in order, who is still in their pre-flight, and the hold, by whom, until when
  and why. A second hold says who holds. A task's agent is refused (its chat says it is one); a space whose merges go through a
  pull request has no line of Shepherdr's to hold, and says so. The hold is kept in `tasks.json` with its expiry, so it
  survives a restart (the Shepherdr that comes back reads it and ends one found past its time); every hold, release, expiry
  and wait that gave up is one `shepherdr: line hold on <space> …` line of the server's log. **A reservation never outlives
  the command that waits for it**: when that command ends before the hold took effect, whatever the reason (its own limit,
  an interrupt, the connection closing), the reservation is cancelled with a log line (`… command went away while the hold
  waited …`) and the line goes on as it was; a hold that took effect is kept to its expiry, or its release. A merge a train
  already took along, or with nothing to merge, does not wait for the hold: it has no turn's work left.
- A merge that waits in line behind another, or runs its gate, past `shepherdr merge`'s 90 s: its agent is told to end
  its turn instead of polling, and Shepherdr wakes it with how it went (merged, refused with the gate's lines, or a
  conflict). Waiting in line or in its gate, a task holds none of the machine's slots: its repo's merges go one at a
  time already. Its row names the merge that runs now (`Waiting for the merge gate (POL-223's runs)`), and moves on
  to the next as each one ends. With a merge train, the head's row reads `Running the merge gate (a train of 3)` and
  each rider's reads `Going in with POL-223's merge train`; a rider's own `shepherdr merge` then answers that it went in
  with that train. A task written to after it reported (a coordinator's "rebase on main and merge") is
  working again, not done; its own `shepherdr merge` says it is done again, so it shows as Merging, never Needs you,
  while its agent waits as told.
- A task that goes back to work in the worktree it had (its agent starts again, the way back moves it to its primary, a
  backup takes it over, a queued task gets its go, or words take its agent back from rest: your answer on a card, the
  advisor's, a message to a task that waits on you, is To do or reported ready) is first brought up to its base: what was merged meanwhile (build
  settings, the check, its tools, AGENTS.md) reaches it at once instead of only at its merge. A clean worktree is rebased
  on the base; one with work not committed is left alone, and a rebase that conflicts is undone, so the worktree is
  always as it was or on top of the base. Its chat gets a small card (`Rebased on main: 3 new commits in main`), and its
  agent is told what came in, that AGENTS.md changed when it did, and, when it was not rebased, to commit and rebase at
  its next good point. The base is the one here, which merges keep up to date: nothing is fetched. An agent mid-turn (a
  permission, its CLI's own question) is never rebased under it.
- When a task's agent can't go on (out of allowance, signed out, its provider still down after the tries), its
  **backup agent** goes in, once (a start that fails leaves a later one to try again), then the next of its chain where
  that one can't go on either ([settings](settings.md#a-chain-of-backups)): Settings → Models → Routing (or Agents → Tasks →
  Chain) → Backup 1 (`task.fallback`, Codex unless set, or
  off), on its own `backup.model` and `backup.effort`. The same CLI as the agent that can't go on starts again on that model
  and effort and resumes its own session, so nothing is lost, its worktree and branch unchanged; another CLI takes
  over in the same worktree and branch, with the brief and a short handover: who it takes over from and why, the
  branch's commits, what lies uncommitted and the chat so far. Either way a card in the task's chat says who went in
  and why. If the backup can't go on either, isn't installed, or is set to a model its CLI doesn't have, the task
  needs you: its chat says why where a backup setting is the reason, and one that couldn't start at all shows as
  `Went wrong`.
- A coordinator that can't go on is backed up the same way, when Settings → Models → Routing (or Agents → Coordinators →
  Chain) → Backup 1 (`coordinator.fallback`, off unless set) is on: the two backups have their own model and effort, and the coordinators'
  own pair (`coordinator.fallbackModel`, `coordinator.fallbackEffort`) reads `backup.model` and `backup.effort` while it
  is at default, so one backup can be on Claude Code and the other on pi, each on a model its CLI has. The same CLI starts
  again on that pair with its session, or another CLI takes the chat over — a different conversation partner, which the
  card in the space says — with the chat so far and its open tasks, its tasks going on as they are, and on the
  coordinators' Model and Effort where they are set, else on the model and effort it ran on. Once, until you start it
  again yourself (⋯ → Restart agent, or `shepherdr restart`); off, a backup already gone in, or one unable to go in, the
  space's chat says so and you are alerted. A backup that is at its limit or out is never taken past it: the coordinator
  waits, and takes the first one with room over once it has room (see [Most agents at once](settings.md#models)).
- A reviewer has a backup of its own, and it is words in the brief rather than an agent Shepherdr runs: a reviewer is
  the task's own agent reviewing, so a reviewer that is out of allowance would leave that agent stuck at the review.
  Settings → Models → Routing (or How tasks work → Reviewer → Chain) → Backup 1 (`reviewer.fallback`, off until set, with
  `reviewer.fallbackModel` and `reviewer.fallbackEffort`) makes the brief's Reviewer line name it: "If that reviewer
  cannot run at all (out of allowance, signed out, its model is gone), review with … instead for that round only, and
  say in your summary that you did." Every round runs `shepherdr review <id>` then passes the prompt file its answer
  names to `shepherdr review <id> --run <that-file>`: the first counts the round (the caps decide the reviewer, the
  primary when it has room and is not out, else the first backup that has; its answer says why, e.g. "Codex is at its
  limit, 4 of 4 at once") and writes the reviewer's prompt under the task's `$SHEPHERDR_TMP`; the second opens that
  reviewer interactive in a new tab of the task's herdr space, beside the task's agent, labelled as its reviewer and with
  `SHEPHERDR_CHAT=<id>/Reviewer`. It is read-only where the CLI supports it (Claude plan mode, Codex sandbox, agy plan
  mode); pi and OpenCode keep bash to run git, with changes forbidden by the prompt. The human watches it in herdr and in
  the task's terminal view. The agent raises its
  shell tool's timeout to at least 1020 s (17 min) for this command (a round may wait 90 s for a reviewer first; 600000 ms
  per call in Claude Code and OpenCode backgrounds it
  rather than stopping it — the agent keeps waiting; at least 960 s in pi): a client that times out leaves the pane and
  the lease running without the findings. It is never a second opinion after findings. When every reviewer is full or out, the command waits up to 90 seconds, then tells the agent
  to end its turn; a round is counted only once a reviewer frees, and the agent is woken with the reviewer to use. Its
  reviewer holds a slot from the count until the pane round ends (a `--run` frees it itself), or for a headless fallback
  until `shepherdr review <id> --done`, the task's report, stop or end, or 45 minutes after the round was counted (or
  after its agent's turn ended without `--done`). A restart of Shepherdr keeps no such slot (it is in memory, as the advisor's are): the
  agent's next `shepherdr review` counts and leases a new one, and a round that waited for a reviewer still waits for it. The
  round's record is kept past the slot: a `--done` after it ended still records the commit that round reviewed. Set Everywhere, for a machine, for a space or by its coordinator for one task (`task add --set
  reviewer.fallback=pi`), the most specific winning; with none set, or with Review off, the line reads exactly as it
  always has. The prompt is Shepherdr's own, from `skill/shepherdr-reviewer/PROMPT.md`, filled with the task, its brief,
  the base and merge-base, the repo's rule files that exist and one findings format for all five CLIs and a subagent:
  the reviewer reads `git diff <merge-base>...HEAD` and `git log` itself, never a pasted diff (a huge one once stalled a
  round for 540 s with no output). A round after the first also gets `git diff <last-reviewed>..HEAD` as its focus, with
  the whole change still read for context; where a rebase left that commit off the branch, it says so and asks for the whole
  change again instead of calling itself the first round. The agent writes no prompt of its own. `--run` sends that file to the pane, waits up
  to 900 s with progress on stderr, reads the reviewer's last plain message from its own CLI log (not the screen) and
  closes the pane. A round cut by the timeout
  prints what the reviewer had written so far, marked cut short, so the agent can use it or fall back to one subagent
  review instead of starting over; a provider error in the reviewer's log does the same 45 s after it, unless the reviewer
  goes on from it. Headless is only the fallback when a pane cannot open (no herdr space, or the CLI
  will not start interactively): the answer says so and gives the CLI's line to run in the foreground, stdin closed,
  under `timeout 900` with its shell tool's timeout raised as far as the harness allows (600000 ms per call in Claude
  Code and OpenCode, where the call then backgrounds rather than stops; at least 960 s in pi), followed by `--done`.
  That run streams its output to a file as it is written; after a timeout the agent reads the file first and uses
  findings already there instead of starting over. The reviewer itself holds no slot longer than the 45-minute lease
  above. The template asks for one finding per item with a tag, file:line and the fix; a reviewer that cannot run a
  check in its read-only sandbox lists it under "Not run in my sandbox:" for the agent to run and report in `--facts`,
  and a "Shepherdr feedback:" line about Shepherdr itself is copied there too, where the coordinator reads it in the
  ready line's Facts.
  Shepherdr does not nudge an agent towards that backup, because it has no exact way to tell a reviewer that cannot run
  from one that is merely full: the only failure it reads as a provider's is a cut-off turn of an agent it started
  itself (`retry.ts` on that chat's own `error` event, and `checkCut` needs the agent's record), and a round it opened
  in a pane that fails to start reports the fallback instead of blaming the model. A nudge would rest on a guess, and a
  wrong one would send an agent to its backup reviewer over a normal finding.
  The brief's words are the trigger, and they are the way back too: every round asks `shepherdr review` first again, so a
  reviewer goes back by itself as soon as its primary answers (a task already running keeps the reviewer
  its own brief named); with **tell me** (below), Shepherdr also asks the primary reviewer whether it answers
  again while a backup reviewer is set, and says so ([settings](settings.md#when-the-primary-is-back)).
- **Going back.** Once the primary answers again, each agent still on a backup, and each one cut off for good on the
  primary itself, starts again on what Settings name, when it is idle — never mid-turn, never a paused task, never one
  asking you something — a free slot at a time and before any new task, with a card in its chat, and its backup may
  take over again the next time the primary runs out; at most three times a day per role and space, after which it
  waits for you. While every model of a space has run out, its new tasks wait instead of starting only to be cut off. Settings → Agents → When the primary is back (`backup.watchReturn`): **go back**,
  the default; **tell me**, a card in each chat still on a backup naming the way back (⋯ → Restart agent, or `shepherdr
  restart <id>`; for a reviewer `shepherdr set reviewer.model <id> --space <name>`, a plain set being Everywhere's),
  and nothing switches; or **off**. It goes back to what Settings name now, never to what ran before, and it is never
  a decision of the takeover itself.
- Status, coordinators' too, is what the agent reports of itself. Every Claude Code Shepherdr starts gets a settings
  file of its own (`--settings`, in `~/.shepherdr/hooks/`; your own settings are never touched) whose hooks record
  each event: a turn starts or ends, what still runs in the background as it ends, a permission prompt (a subagent's
  too), its question tool, a plan. A turn cut short (Esc, a prompt turned down) runs no hook; its transcript says it
  ended. herdr's reading of the screen counts only where the agent reports nothing: Codex (its hooks each need
  trusting in a dialog first, and it writes OSC 7501 itself, which herdr will pass on), pi (it tells only a turn's
  end), an agent started before this, or a menu up between turns that no hook tells of. One function (`statusFrom` in
  `server/live/agents.ts`) decides, so taking herdr's OSC 7501 program status once it passes that on is one change.
- An agent's own Shepherdr commands never ask: not `ask`, `status`, `ready` or `merge`, and not the verbs it works with
  all day — `task`, `automation`, `heartbeat`, `artifact`, `space`, `set`/`unset`, `alert`, `plan`, `pr`, `checks`, `todo`,
  `show`, `models`, `help`, `secret list` and `secret ask`. The settings file Shepherdr passes at launch carries a
  `PreToolUse` hook (`server/live/readers/own-commands.ts`) that allows exactly one plain call of that launch's own
  command path — the one Shepherdr puts on the agent's `PATH` — with one of those verbs, either bare or in the launch
  prompt's own `SHEPHERDR_CHAT="…"` form; the words after the verb pass as they are, as before. A coordinator therefore
  runs its Shepherdr commands without a tap; what those verbs change (a setting, a space, a task, a checklist, an
  artifact) is what the human asked it for, and a task's agent can only reach its own task's `todo`, `pr`, `checks`,
  `merge` and `status` — not its `set`, `automation` or `space`, which the command refuses to a task's agent only where
  it says so. Everything else keeps its card: `secret run` (it runs any program) and `secret env` (it writes a file),
  `secret elevenlabs`, a verb not on that list (`restart`, `mode`, `doctor`, the `project` alias), the bare name
  `shepherdr`, and a command line with anything after the command (`;`, `&&`, `|`, a redirect). The Merge setting is
  guidance the agent follows, as before: it is not a check the command makes.
- Claude Code's own Bash allow rules were the other way to do this, and upstream 2.1 does it that way: measured on
  2.1.318, a rule for `<path> status` also let `<path> status; echo hi` run, `secret run` included, which is why here it
  is a hook. An agent already running keeps the settings file it started with, so it asks until it is restarted. On
  another machine (a box) its helper records hooks but decides nothing, so its agents still ask. Codex runs without
  approvals; pi never asks for one.
- On a repo with a GitHub remote that `gh` is logged in to, each task gets a pull request. The shepherdr-agent skill runs
  `shepherdr pr <id>`: it pushes the branch and opens a draft with the task's id in the title (`SHE-12: …`, as our
  squash-merge commits are named, so a pull request is found by that id) and a short body: the task's id, the agent's
  summary, its proof (the facts the task reported) and the brief's gist (what was asked, still reachable here and in
  the task), plus a "Generated with" footer. Reporting it ready rewrites that body with the summary and proof; it
  never changes the title, so one the human edited by hand on GitHub stays as they left it. Shepherdr sets a title only
  when it opens the pull request. `shepherdr checks <id>` waits
  for GitHub's checks (merging waits for them only when Settings → How tasks work → Merge is "after GitHub checks", or the task's --set says so);
  failed ones go back to the agent to fix. Reporting it ready takes the pull request out of draft.
  While it waits, Shepherdr looks at it every two minutes and passes news on to the resting agent once, in
  `<shepherdr>` tags: a check that failed (its link and the end of its log) and new reviews and comments with words (a
  bare approval is not news). The agent decides what to do (shepherdr-agent says how); Shepherdr only passes it on.
  A pull request merged there by hand (squashed too) ends the task: it reads Done, merged, and no second pull request is
  opened for work that is in.
  Its number shows on the task's row, links from its chat's header and from the Done card. The remote is read live, as
  written and as git rewrites it (`url.insteadOf`), and `gh` is told the host (`GH_HOST`, such as `github.localhost`).
  No remote, or no `gh` login: tasks merge here, as below. Logged in but GitHub not answering: nothing merges until it
  does.
- The agent merges when its brief or you say so: `shepherdr merge <id>` squash-merges the branch into main.
  On GitHub that goes through its pull request (opened then if the agent never did), as soon as the agent's own checks
  pass (in Shepherdr: the quick pre-ready check, `bun run check:local --quick`, and the space's merge gate where it has
  one, AGENTS.md). On its own it waits only for the checks GitHub says the base branch requires (branch protection or a
  ruleset): a red or running optional check does not hold the merge, though it still runs on the pull request and on
  every push to main. GitHub itself still enforces approvals and its merge queue. When GitHub cannot say which checks
  are required, every check counts, including ones still running, so a required one is never treated as optional. With Settings → How tasks work →
  Merge on "after GitHub checks", it merges only once all of GitHub's checks pass; `shepherdr checks` is strict too,
  whichever setting is in force. Either way only
  at the commit this machine has (`gh pr merge --squash --match-head-commit`), then its branch on GitHub is deleted
  and main here is pulled, so Shepherdr's own update sees the merge. Failed checks are sent back to the agent. A branch
  behind main is merged as it is: rebasing it would make a new commit and run all of GitHub's checks again, and again
  each time another task lands meanwhile. Only a conflict with main is rebased (by `shepherdr merge` when git can, else
  by the agent), and when waiting for GitHub's checks they run on that commit before it merges. With a merge gate set
  (above) it is different: the branch is brought onto GitHub's base (`origin/main`) as it is now, whether it moved
  cleanly or not, and the gate runs on that very commit before anything is pushed, so the gate checks what will land.
  For a few hours after a task merges through its pull request, Shepherdr watches GitHub's runs on main: once one fails,
  the space's coordinator hears it once (news), with the failing run, the end of its log and the tasks merged since main was last
  green, and decides on a fix-forward task (Autopilot adds one by itself). It hears again only after main was green. GitHub's
  merge queue would test each one on top of the others, but it needs an organisation's repo. Elsewhere it is rebased
  and squash-merged into main here (and main pushed when there is a remote). Work of your own left uncommitted in that
  checkout stops this only when the merge would write over it, and the refusal names the file and says what to do; a
  merge that leaves it alone goes in, and your edit stays uncommitted (nothing is stashed, and nothing is reset). Then
  the task is marked merged. Once the agent's turn ends, the task is put away through herdr: the worktree removed (which
  closes its space and agent), then the branch deleted. Nothing is forced: a checkout with uncommitted changes, or a
  branch with work main lacks, is kept and said so (in the coordinator's news and in `shepherdr status`), and its space
  and agent close all the same.
  Each task has one temporary folder of its own (`<system temp>/shepherdr-task/<id>`), given to its agent, reviewer and
  headless runs as both `TMPDIR` and `SHEPHERDR_TMP`: proofs, proof homes (`SHEPHERDR_HOME=$SHEPHERDR_TMP/home`),
  screenshots and scratch go there. Putting a task away stops whatever still runs from that folder and removes it; a task
  that keeps work keeps its folder, named in `shepherdr status` beside the kept worktree, until that work is removed. At
  start only the server that owns those tasks sweeps their folders, and it touches nothing outside that root. A task on
  another machine gets its folder on that machine as well; put-away and the start sweep run on the main server and cannot
  reach the copy there, so cleaning the remote copy is left to that machine.

  Something still running in its space puts it all off until later. You can also just ask its coordinator to merge it.
  Task agents learn the way from brief to merged from [shepherdr-agent](../skill/shepherdr-agent/SKILL.md): the review the
  brief's Settings block asks for (Settings → How tasks work → Review, Reviewer, Must fix and Review rounds, and the
  backup reviewer for a reviewer that cannot run at all; the agent runs
  it however it sees fit, a subagent or a
  headless CLI, and asks `shepherdr review <id>` for each round, which counts it, at most Review rounds, and names its reviewer), what the change broke, left
  undone or added beyond the brief; only the choices no experiment can
  settle as cards for you, and your yes before anything irreversible; the proof in one small artifact; ready with a facts line; then merge or ask. How to
  build and check the work is the agent's own judgment: Shepherdr only gives it the brief, your defaults and the house
  rules.
- One menu holds a task's controls: its row's ⋯ (a mouse finds it on hover; on a phone the ⋯ always shows, or hold the
  row) and its chat's ⋯ have the same ones. It ends a task three ways: Stop, Done and Delete. Stop closes its agent and
  its space and puts it in To do, its work kept (a worktree with unsaved or unmerged work stays, one with none goes with
  its branch), and writing to it opens it again and resumes it; Stop asks first. Done asks first only when work would
  stay unmerged. Delete always asks first. The menu also holds Pin, Restart agent and Priority…, and Archive (a working task asks
  first: its agent stops) or Unarchive.
- A task with nothing to merge (an answer, research, or work no longer wanted) is Done: Done in its menu, or `shepherdr
  task close <id> [--summary "..."]`, or just ask its coordinator. Its agent stops, its space closes, its worktree and branch go when
  they hold nothing unsaved or unmerged (else they are kept, and it says so) and it shows in Done with its summary
  (Nothing to merge by default); its card in the space's chat says so. An agent whose `shepherdr ready` finds no changes on
  its branch goes straight to Done the same way. One whose branch's work is in its base already, though not as its
  commits (its pull request merged there by hand, a squash merge, or the work itself), is Done (merged) instead: ready
  says so, and no pull request is opened for what is in.
- A change merged by hand (the gate refused a protected file, and the human said yes to a commit on the base made outside
  `shepherdr merge`) ends as Merged, not as Nothing to merge, so what reads a task's status (a board's card, Done · Merged)
  sees a change that landed. `shepherdr task close <id> --merged <sha> [--summary "..."]` takes the commit that merge made:
  Shepherdr checks that it is on the task's base (the remote's too, for a merge made on GitHub) and refuses it, with why and
  with nothing changed, when it is not. The task is then Done exactly as `shepherdr merge` leaves it (Merged, the merged
  news and the card, its numbers in Ranking, the commit in its record), and its agent, worktree and branch are put away the
  same way, kept and said so when they hold unsaved work or work the commit does not hold. Without `--merged`, `task close`
  on a branch whose tip is in its base already (merged with a merge commit or a fast-forward) and whose agent made commits
  on it records it as merged too, and says so; a branch that never changed, or only caught up with its base, stays Nothing
  to merge, and so does one with work the base lacks. A squash or a cherry-pick leaves the branch's commits out of the base,
  which that check cannot see: name the commit. Done in a task's menu does the same.
- `shepherdr task stop <id>` is Stop from the menu: it closes a task's agent and space and puts it in To do. Its work
  stays, as above. Writing to the task opens its space again (or makes a fresh worktree) and resumes its agent.
- `shepherdr task delete <id>` removes a task for good, and only when you plainly ask its coordinator to: its agent
  stops, its space closes (with anything else running there), its worktree, branch, chat log and record go, so it
  leaves every list, and nothing is posted. A worktree with uncommitted changes, or a branch with work main lacks, is
  refused with what it holds, unless `--force`. A merged task can be deleted too: its commits stay on main. Its number
  is never given out again.
- Archive a task from its ⋯ (its row's or its chat's), or ask its coordinator
  (`shepherdr task archive <id>`, only when you ask). It leaves every list and count but keeps its record, chat and
  summary: ⌘K finds it, and **Archived · 12** at the bottom of the tasks list shows a space's archived tasks, the
  latest first, each with Unarchive in its ⋯ (`shepherdr task unarchive <id>`). Archiving a working task asks first:
  its agent stops, as with `task stop`, and its work stays. Writing to an archived task brings it back. Done tasks
  (merged or closed) archive themselves after a week: Settings → Tasks → Archive Done after (`tasks.archiveAfter`: a
  number of days, or off; each machine keeps its own). `shepherdr task list` leaves archived tasks out; `--archived`
  lists them.
- The field at the top of the Tasks and the Artifacts lists filters them as you type (F gets to it on a keyboard):
  tasks by id, title, status line or summary, Done and archived ones too; artifacts by title or the task that made
  them. Esc clears it.
- Leftovers of merged or closed tasks are swept up when Shepherdr starts and every hour after (a merge updates main,
  and the restart that follows can cut a clean-up short). Only tasks Shepherdr made and finished are looked at, never
  one whose agent is at work or that you talk to again, never your own worktrees or branches, and nothing while herdr
  does not answer. A branch counts as merged when main holds its exact tree (what the squash merge made), when
  squash-merging it again would make its task's own squash commit (so nothing came after the merge, however main
  moved on since), or when merging it into main would change nothing. Work a Done task kept (an uncommitted change, or a
  branch main lacks) is named again in this space's news once a week. Settings → Tasks → Remove kept work after
  (`tasks.keptExpiry`) makes the sweep remove it this long after it was kept, saying so in news; off, the default, only
  reminds. A task written to after its work was kept, or whose work was opened again in herdr, is never removed.
- An archived task's chat keeps its attachments until Settings → Tasks → Remove chat files after (`tasks.inboxKeep`) is
  set: when the task archives, files older than that are removed from its chat and a removed picture or video says so in
  place of the tile. Off, the default, keeps them until the task is deleted, which still removes its chat's files.
- While a task's agent works, it says itself what it is doing and how far along it is, at the start, at each natural
  step and at least every 5 minutes, asked for at most 30 characters ("Fixing the two failing tests", not
  "Rebasing onto main, then running the whole test suite") for a 360 px phone's task row, revising its time left
  honestly when the work takes longer: `shepherdr status <id> "Fixing the two failing tests" --done 40 --left
  5m` (its instructions tell it to). Shepherdr guesses nothing: it shows what the agent said, and counts the minutes
  left down while it works. Past five minutes (or its own time left), that line reads as older instead: `· 12m ago`
  takes the place of the countdown,
  under the dot too, so an old line never looks current. Its dot fills like a pie with
  the % done and the minutes left sit small under it in the same orange (`6m`, `<1m`); its row's second line says
  what it does, asked for at most 30 characters for a 360 px phone row; a longer line is cut at 40 characters at a
  word, so the title and that line each keep the row's width. A third, fainter
  line says what its agent runs on, while it works, merges or waits on you with its agent there: its CLI, provider and
  model (`pi · Spark (local) · qwen3.8-flash-next…`, `Codex · gpt-6-sol`), cut short when it is long (no tooltip: a
  screen reader hears it in full, with the provider's name and the effort, `Runs on pi · Spark (local) ·
  qwen3.8-flash-next-mlx4-mtp-tensorfold (high)`), and the minutes left stay level with the second line. Its chat header
  says the same with the minutes at the end (`Fixing the two failing tests · ~6 min`), or its age once it is old.
  Coordinators report no
  progress: their typing dots say a message is on its way (at once for yours; for news, once the reply shows on its
  screen and isn't a hidden `<no-reply>`); while they only work in the background they show nothing (no dots, no word in
  the header). Task titles
  are asked for at most 30 characters, about what a 360 px phone's task row gives; 32 are still accepted. A status
  line longer than 40 characters is cut at a word, so an older agent's longer line still draws. An agent that waits on you
  keeps its last line, frozen at its % (its minutes stop too);
  once it reports ready, or waits for a go or for other tasks, it has none.

- New tasks capture their space's base branch when added. Use `shepherdr task add "Title" --brief "…"
  --base feature/topic --space NAME` to choose another target for just that task. Its list, chat and
  `shepherdr task show ID` show the target before merging. With an origin remote the branch must exist there and is
  fetched before work starts; without origin a local branch is required. GitHub write access (or a non-GitHub
  remote's push access) and local repository write access are checked before starting. A failed check starts no
  agent. A branch available only on origin gets a local counterpart when the worktree starts.
  Rebase, pull requests and merge use this captured target. A pull request retargeted on GitHub must be corrected
  before Shepherdr will merge it. Branch protection and merge rules still apply at merge time.

- A task can take a pull request that is already open instead of opening a second one:
  `shepherdr task add "Title" --brief "…" --pr 42` starts the worktree at that pull request's head, and
  `shepherdr ready ID --pr 42` or `shepherdr task start ID --pr 42` takes one later, and `shepherdr pr ID` then keeps
  this task's work on it. Its number, not the task's branch, identifies it from then on, so its checks, review and merge
  follow it.
  The number must name an open, non-fork pull request in this task's repository, targeting this task's base branch, not
  held by another task; each of those is refused with why before anything is pushed. A branch that does not hold the
  pull request's latest commit is refused too, and the push to its head is never forced. `--pr ""` lets go, so the task
  opens its own again. Omitting `--pr` changes nothing for a task that never took one, including the tasks that
  polylog-bridge adds.
