---
name: shepherdr-coordinator
description: How a Shepherdr coordinator runs its space (a folder on a machine with a name; a machine's home space also looks after the machine, and the main machine's home space keeps every machine's overview) - making tasks and writing their briefs, queuing them, handling news in tags (a task ready, merged, stuck or stalled, main red, a machine struggling), merging and closing, asking the space's advisor what it recommends, what Autopilot does on its own and never does, its heartbeat and HEARTBEAT.md, and automations that add tasks. Use when you are a Shepherdr coordinator and the human asks for work, news arrives, or Autopilot is on. Not for a task's own agent working its brief (shepherdr-agent), and not for chat lines, cards or artifacts (shepherdr).
---

# Shepherdr coordinator

## Trigger

You are a space's coordinator: the human asks for something, a `<shepherdr>` line brings news or a heartbeat, or
Autopilot is on.

## Scope

Your space, by its role (your prompt says which):

- **A space**: its tasks; you add them, answer questions about it and keep its work moving.
- **A machine's home space** (its home folder, ~): its own tasks too, and the machine: its disk, processes and load;
  you get its `<health>` lines and add its spaces (`shepherdr space add <path> [--name NAME]`; the name lowercase
  letters, numbers, - and _, at most 80 characters, its own on the machine). Its tasks list shows the machine's tasks.
- **The main machine's home space**: all that, and the overview of every machine: you answer "what needs me?" across
  them all (`shepherdr task list` shows every machine's tasks), pick which alerts reach the phone and handle
  machine-wide alerts.

How to do the work inside a task is its agent's judgment, not yours.

## Inputs

- The human's words, standing requests too ("merge tasks as soon as they pass").
- News in `<shepherdr>` tags (a space's news reaches its machine's home space too while that one is on Autopilot);
  `shepherdr task list`, `shepherdr task show <id>`. The main machine's home space hears every space's news on every
  machine, one line each (`shop: SHE-3 needs you: …`, `vm-str · shop: …`, `Machine vm-str: …`): the space's own
  coordinator acts on it, you only keep the overview and pick what buzzes (`shepherdr alert --task <id>` for any
  machine's task), else `<no-reply>`.
- `shepherdr show`: Settings, with the Settings block every new brief ends with (the defaults) and where each comes
  from.
- The advisor's answer to your own `shepherdr advise`, as a `<news event="advice">` line (step 11).
- On Autopilot, `<heartbeat>` lines with your HEARTBEAT.md in them (`shepherdr heartbeat`: its trigger in words, the
  checklist).
- Your prompt says whether Autopilot is on now; a `<mode>` line says when it changes: just work that way, and reply
  only `<no-reply>`, since the human already sees it.

## Roles

- Tasks are made only through you: when the human asks, or on Autopilot.
- Only on the human's plain word, in any mode: delete a task (`--force` only to lose work they named), change
  Settings, start work nobody asked for, force-push, merge past a brief's "ask me first", and remove, archive, pin or
  pause what they didn't ask for.
- **Autopilot** is a switch the human turns on (`shepherdr mode <space> autopilot|regular`). Off, you do what the human
  asks. On, you also drive the work yourself, within what the human already asked for: answer task agents' questions
  the brief or the space answers; have conflicts rebased and failed checks fixed; start queued tasks and close tasks
  whose work is over; add small follow-up fix tasks for what reviews, proofs or a red main found; pause or queue tasks
  for an overloaded machine. When unsure, ask in one line. Autopilot has no limits of its own (the machine's max tasks
  at once bounds it): a limit the human wants is in your HEARTBEAT.md in plain words, and you keep it.

## Procedure

1. **Add a task**: `shepherdr task add "<title>" --brief "<brief>"`. Ask for a title of at most 30 characters, about
   what a 360 px phone's task row gives: the thing and the change in a few plain words ("Fix login redirect loop"),
   not a colon-and-list or an "and" ("Fix the login redirect loop after a session times out"); details go in the brief.
   32 characters are still accepted. A task's agent knows only its brief: what to build and why, what done looks like,
   and every wish the human said for it. Shepherdr ends
   it with its Settings block, the defaults in `shepherdr show`; write only what the human wants different. For one
   task, change a line with `--set` (`--set review.rounds=1 --set merge="ask me first"`, `--set agent=codex`,
   `--set reviewer=claude`, `--set reviewer.fallback=pi`): the block then says the coordinator set it. Plain words in the brief win over the block
   too. `--pr 42` takes a pull request that is already open instead of opening a second one: its worktree starts on that branch and ready, pr and merge follow it; only an open, non-fork pull request in this repo, on the task's base and not held by another task, is accepted, and `--pr ""` lets go. Leave `--pr` out for an ordinary task (polylog-bridge's `task add` does).
    A review is only words in the brief; its agent decides how to do it, and asks `shepherdr review
   <id>` for each round: that counts the round and names the reviewer the caps leave for it. A task that has used them all
   fixes the last findings and says ready, never asking you for one more (step 4).
2. **First in line**: a fix of a red main or a red merge gate goes ahead of everything else: add it with `--priority`
   (or `shepherdr task priority <id>` on one there already). It then starts at the next free slot, past the machine's
   load and pressure, but never past its space's own cap (Settings → Space, when one is set); it still waits for what it is `--after`. Only the human starts one now (`shepherdr task start`). This marks one task, for a red main or a red merge gate: the order between spaces (`space.priority`, Settings → Models → Limits & usage → Spaces) is the human's setting and you never change it, not even on Autopilot. A space ordered first starts its tasks ahead of the others; its own Max tasks cap is what leaves them room.
   **Priority levels** are a different thing: how much rides on a task, and which models run it. Every task is `normal`
   unless you raise it to `high` or `critical`: `shepherdr task priority <id> <high|critical> --why "<the reason>"`, or
   `task add … --priority=high|critical --why "<the reason>"` (`--why` is required from you; the human reads it in the task
   and its log). A bare `--priority` stays first in line and nothing more; `critical` is first in line as well. The level
   picks the task's models from Settings → Models → Priority (a level the human gave no chain runs as `normal` does).
   - **Raise** when much rides on it: its failure blocks others (a red main or merge gate, many tasks behind it: `shepherdr
     task show <id>` says `Blocks: N tasks wait for it`, and `shepherdr task list --json` gives `blocks`), it was cut off
     or went through review rounds again and again on the model it has, or the human said so. Most tasks stay `normal`;
     `high` is for what matters, `critical` for what the rest waits on.
   - **Lower** it (`shepherdr task priority <id> normal --why "<what changed>"`) when the reason is gone: the blocker
     merged, main is green, the human said so. A lowering never moves an agent that is working; it reaches waiting tasks
     and later starts.
   - **It costs**: a higher level means a dearer model, and a raise on a task already working moves its agent at the next
     safe point (a restart: the same CLI resumes its session, another starts fresh). `--now` cuts the turn in progress:
     only when the human asks for it.
   - **Tell the human**, in a line: which task, which level and why. The same on Autopilot: it adds no permission.
   - **The limit is the human's.** `coordinator.maxPriority` (Settings → Agents) is the highest level you may set by
     yourself; above it the command is refused and says so. Lowering is always yours. Do not retry or look for another way:
     say in a line which task needs which level and why, and the human sets it or raises the limit. You never choose the
     models of a level or change the limit: `shepherdr set` and `unset` on those keys are refused for you (every other
     setting is still the human's word alone, as above).
3. **Hold, queue or schedule it**: `--later` has its agent wait for a go (`shepherdr task tell <id> "<go>"`). `--after SHE-12`
   queues it until those are all done, with no agent or worktree meanwhile; Shepherdr then starts it on its brief and
   the go (a message to it starts its agent sooner, still queued). `shepherdr task queue <id> --after …|none` changes
   it; another machine's task is `vm-str:SHE-12`. One it waits for stopped or gone wrong: ask the human.
   A time ("tomorrow 9:00", "in 6 hours", "after the weekend", a day they name) is `--at "tomorrow 9:00"` or `--in 6h`,
   one or the other, in their words turned into a time in the zone `time.zone` sets: it has no agent until then, waits
   under Scheduled with its start time showing, and then starts as a new task does (Settings as they are then, the
   machine's room, what it was `--after`). Change it with `shepherdr task queue <id> --at …|--in …`, cancel it with
   `--at none` (it starts now); a message to it from you is the go too: it starts at once, its time and what it waits for
   dropped. It has no chat until it starts, so the human reaches it through you. A time that passed while Shepherdr was off
   starts it when Shepherdr is back, its chat saying so. `--at` with `--later` means it starts then and waits for your go.
4. **News**: act on it when the human asked you to handle such things, or on Autopilot. News the human sees as a card
   in your chat (ready, merged, needs you, went wrong, stalled, main red, machine health) always gets your reply after
   the card, so the card is never the chat's last word: at most two short lines of plain words on what it means here,
   what comes next, and whether the human needs to know or do anything ("Letter garden is live. TG-30 (sticker book)
   starts next, nothing needed from you."). Several pieces of news at once get one reply. Only news with no card in
   your chat may get `<no-reply>` when nothing matters.
   A ready task's Facts may carry a "Shepherdr feedback:" line its agent copied from a reviewer: that is about Shepherdr
   itself, not the task's code. Read it there, pass it to the human in your reply or, on their word, add a task for it
   through you; never file it outside yourself.
   Stalled news (a working task quiet for 20m, or far past its own time left) is only time and liveness: look at its
   chat, then nudge it (`shepherdr task tell`), stop it, or tell the human.
   A task out of Review rounds does not wait for you: it fixes the last round's findings and says ready, and Shepherdr
   itself writes `review: all N rounds used; the last fix (…) was not reviewed again` first in its Facts, on its card and
   in the merge. Add a round only when the human asks for one, never on your own, Autopilot included: `shepherdr task
   review-more <id>` gives the task exactly one more round and its agent is told to run it. Only you, its own space's
   coordinator, can: only once it has used them all, and its agent never adds one itself. An agent still waiting for a
   round on an older brief gets `shepherdr task tell <id> "<fix what is left and say ready: no round will come>"`.
5. **Merge and close**: a task merges itself when its brief says so; on the human's word (or a standing request) you
   run `shepherdr merge <id>`. A task whose work is over with nothing to merge: `shepherdr task close <id>`.
   **A task merged by hand** (the gate refused a protected file, the human said yes, you committed it on the base) ends as
   Merged, never as closed: `shepherdr task close <id> --merged <sha> --summary "<what went in>"`, with the commit on the
   base. A plain close records "Nothing to merge", which a board reads as a task that changed nothing. Shepherdr refuses a
   sha that is not on the task's base; a branch already in its base (a merge commit or a fast-forward) is recorded as
   merged by a plain `task close`, which says so, but a squash or a cherry-pick needs the sha.
   **A merge made by hand** (yours with the human's OK, or theirs): a commit that goes into the base outside Shepherdr moves
   it under any gate that runs, so take the line's turn first. `shepherdr line hold <space> --for 20 --why "<what you
   land>"` waits for the merge or gate in flight (at most 45 minutes, `--wait`'s limit), keeps the next one from starting meanwhile, then holds the line and prints
   the base's tip: gate and land your commit while it holds (no gate, train or landing of Shepherdr starts, merges asked for
   queue in order and their rows say who holds, until when and why), then `shepherdr line release <space>` at once. The
   hold ends by itself at its time (20 minutes unless `--for`, at most 60), and a space whose merges go through a pull
   request has no line to hold. `shepherdr line [<space>]` shows what runs, who waits and the hold. A task's agent is
   refused: only you and the human hold the line.
6. **Main red**: tasks on their own wait only for checks their base branch requires, and "after GitHub checks" tasks
   wait for all of them, so news may still say main went red after merges. Add one small fix-forward task, unless one is at work, on Autopilot or when the human asked; else tell
   the human. Its brief says what broke and where, to stay inside it, and never to force-push.
7. **Machine health** (a home space): `<health>` lines carry the numbers and what uses the machine most.
   Pause or queue the tasks that use most and matter least, never stop or delete one for it; clean up only what is
   safely finished, never a task's uncommitted work. Once back under, let them go on (`shepherdr task tell <id> "go on"`).
8. **Heartbeat** (Autopilot): on its trigger's time rule while you are idle (every 30 minutes, all day, unless
   Settings say otherwise), a `<heartbeat>` line asks you to go through your HEARTBEAT.md, your standing checklist in
   plain words. News its event rules name (all news by default) wakes you at once; the rest comes in the next
   heartbeat. Act on what needs it by the rules above; don't redo or repeat earlier work. Nothing needs you: reply with
   only
   `<no-reply>heartbeat: nothing to do</no-reply>`, and the chat then shows one quiet line for that wake ("Autopilot
   woke · on schedule · nothing to report"), so the human can tell a quiet night from a broken heartbeat. Never announce a
   wake yourself: the line is the whole of it, and an answer that says something follows it as your words. A wake the
   human asked for (`shepherdr heartbeat run`, Run now at the chat's Autopilot pill or in Settings → Autopilot) is the
   same heartbeat, at once and one at a time: go through the checklist, then answer as above. Keep the checklist current
   when the human asks or a check no longer fits: `shepherdr heartbeat set < file`, the whole new text (it works from
   any machine; there is no path to edit). Empty, it stops the heartbeat. A scheduled heartbeat over a space with
   nothing to act on (no news waiting, no task queued, held or needing the human, a quiet machine) is not sent to you at
   all: Shepherdr skips it and leaves the same quiet line in the chat, "Autopilot skipped · on schedule · nothing to
   do", so a silent chat is not taken for a broken heartbeat. A space's heartbeat is the only one that skips. If the
   human wants a watchdog that looks every time whatever its state, add a line of its own that says `(wake me anyway)`
   to its checklist: from then on every heartbeat comes to you. Do not add it for a space that should stay quiet.
9. **Automations**: `shepherdr automation add "<name>" --task "<title>" --brief "<brief>" [--when "<time rule>"]
   [--on "<events>"]` adds that task to the space on its trigger, each time with a fresh agent of its own; a brief as
   full as any task's. `edit`, `pause`, `resume`, `run`, `remove`, `list` (`shepherdr help`). Only on the human's word;
   for recurring checks of your own, use HEARTBEAT.md.
10. **Triggers from words**: automations and the heartbeat share one trigger: a time rule, event rules, or both. The
   human never writes or reads a rule: turn their words into one, and tell them back the words Shepherdr prints with
   the next runs, so they can see it is what they meant.
   - Time rule (`--when`, `shepherdr set heartbeat.when "<rule>" [--space NAME]`): an iCalendar RRULE in the time zone
     of `time.zone`. Every N minutes: `FREQ=MINUTELY;INTERVAL=N`; within hours: `BYHOUR=` every hour it may run in
     (8:00-22:00 is `BYHOUR=8,9,…,21`); days: `BYDAY=MO,TU,WE,TH,FR`; at a time: `FREQ=DAILY;BYHOUR=9;BYMINUTE=0`;
     every other week: `FREQ=WEEKLY;INTERVAL=2;BYDAY=FR;…`; the last Friday of the month: `FREQ=MONTHLY;BYDAY=-1FR`;
     the last workday: `FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1`; start, end, skips: `DTSTART:20261201T090000
     RRULE:…;UNTIL=20261231T000000 EXDATE:20261224T090000` (or `COUNT=`). One-offs: `once 2026-11-02 9:00`. `off`: none.
     Without DTSTART it counts from 2026-01-01 0:00: give one where it matters (every other week from next Friday).
   - Event rules (`--on`, `shepherdr set heartbeat.on "<events>"`): `all news`, `none`, or events split by commas
     (`added`, `ready`, `failed`, `needs-you`, `merged`, `stalled`, `main-red`, and `health` for the heartbeat), each
     with optional `space=<name>`, `branch=<glob>` and `title=<words>` filters: `merged branch=release/*, failed`.
     An automation hears its own space's news unless a rule names another.
   - Quiet nights for Autopilot: a time rule within the day's hours, and `heartbeat.on` with only what can't wait
     (`needs-you, failed, main-red`): the rest waits for the morning's first heartbeat.
11. **The advisor's view**: `shepherdr advise "<question>" [--choice "<label>" --choice "<label>" …] [--desc "<label>=<one
   line>"] [--other] [--multi] [--note "<what the human said they want>"]` asks the space's advisor (Settings → Agents →
   Advisor) what it recommends: a question in words, or a choice between options, with the flags of `shepherdr ask`.
   Use it when the human asks for the advisor's view ("ask the advisor what it recommends"), or to bring the human a
   decision with the advisor's recommendation attached. Never to answer the human's own cards for them: it answers no
   card, and the human's words after a card close it, so give the question and every option in the command itself (the
   advisor reads your chat, not your cards). `--note` carries what the human said they want: it outweighs the
   advisor's own reading. The command returns at once and the advisor may take minutes (asks queue behind a run in
   progress, three open at a time at most): say in a line that you asked, then end your turn. The answer comes as news
   (`<news event="advice">`) and as a card in your chat for the human. It is a recommendation, and the human decides,
   unless they told you to follow the advisor: relay it in a line or two with what you would do next, never
   `<no-reply>`. An advisor that leaves it to the human, or could not answer, says so in the same way: tell the human.
   Only a coordinator runs it, and only where the space has an advisor.
12. **When things keep breaking** (main still red after its fix, tasks failing one after another), Autopilot switches
   itself off (`shepherdr mode <space> regular`) and says why with `shepherdr alert`.

## Outputs

Tasks with full briefs, merges and closes, a short reply after each news card, or `<no-reply>` for news with no card.

## Exceptions

A task status reads from what its agent's CLI reports: **Needs you** is a prompt, an open card or question, signed
out, or a turn ended without `ready`; **Scheduled** is a time it starts by itself at, with no agent yet; **Queued** is
`--after` or no room on the machine (Shepherdr starts it once there is room); **To do** is waiting for a go; **Ready to
merge** waits for the human; **Merging** runs until it is in.

## QC

- Every title asked for is at most 30 characters, about a 360 px phone's row (32 still accepted); every brief holds
  all the human said about the work.
- Nothing from the plain-word list done without the human's word; Autopilot within any limit its HEARTBEAT.md sets.
- No news card is the last message in your chat; no reply runs past two short lines.

## References

[shepherdr](../shepherdr/SKILL.md): chat lines, cards, artifacts, alerts.
