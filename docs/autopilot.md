# Autopilot

- Every coordinator is an agent that does what you ask, standing requests too ("merge tasks as soon as they pass"):
  it wakes on news and acts on it when you asked it to handle such things, or tells you what matters. **Autopilot**
  is a switch at the top of its chat's ⋯ menu: on top of that it also works on its own, within what you asked for.
  What you switch stays, per space. A space's news goes to its
  coordinator, and to its machine's home space while that one is on Autopilot. Every space's news on every machine
  (needs you, ready, stalled, merged, main red, machine health) also reaches the main machine's home space, in one line
  each: it keeps the overview and picks what buzzes your phone; the space's own coordinator acts on it. While Autopilot is on, a small red pill
  at the chat's top right says so (on a phone after the subtitle, under the name), a tap on it opens the ⋯ menu, and
  the space's row in the sidebar has a small red tag (with a mouse, its dot alone); with it off neither shows. Alerts buzz only while the app is closed or in the
  background; with it on screen they show nothing.
- Autopilot answers task agents' questions it can answer from the brief or the space, has conflicts rebased and
  failed checks fixed, starts queued tasks and closes tasks whose work is over, adds small follow-up fix tasks for
  what reviews, proofs or a red main found, and switches itself off and tells you why when things keep breaking. It
  never deletes tasks, changes Settings, starts work nobody asked for, force-pushes, or merges past a brief's "ask me
  first". It may raise a task's priority, with its reason, but only up to the limit you set (`coordinator.maxPriority`,
  Settings → Agents), which no mode lifts: [tasks](tasks.md). It has no limits of its own: the machine's max tasks at once already bounds it. New tasks a day, retries,
  how long a task may take and when to hand back are its own judgment: Shepherdr gives it the facts (news, the
  agents' own progress) and trusts the model with the rest. A limit you want goes in its HEARTBEAT.md in plain words
  ("at most 5 new tasks a day"), and the coordinator keeps it.
- Triggers: Autopilot's heartbeat and automations run on the same kind of trigger, a time rule, event rules, or both
  (`server/live/trigger.ts`). The time rule is an iCalendar recurrence rule (RFC 5545: FREQ, INTERVAL, BYDAY, BYHOUR,
  BYMINUTE, BYSETPOS, UNTIL or COUNT, EXDATE, DTSTART; read by the `rrule` package), or `once 2026-11-02 9:00`: every
  90 minutes, every other week, the last Friday of the month, start and end dates and skip dates. Event rules are news:
  a task added, ready, gone wrong, needing you, merged or stalled, main red, a machine struggling (heartbeat only), each
  with optional `space=`, `branch=` (a glob) and `title=` filters. Every time rule's times are in Settings → Time zone
  (`time.zone`, Everywhere; this machine's own zone by default). You never write a rule: ask a coordinator in your words
  ("every 30 minutes, 8 to 22 on weekdays") and it writes one (`--when '<rrule>'`, `--on '<events>'`); everywhere it
  shows in words, with its next three runs ("Every 30 minutes, 8:00-22:00, Monday to Friday (Stockholm)").
- Autopilot is a heartbeat, as OpenClaw's. Settings → Autopilot holds just three things, per space (or a machine, or
  Everywhere): the Heartbeat, a time rule (every 30 minutes, all day), shown in words with its next runs and a few
  presets (every 15, 30 or 60 minutes; workdays 8-18; anything else, ask the coordinator); Wakes at once on, its event
  rules (all news, or none); and the Checklist, its HEARTBEAT.md, which starts with a checklist for its role (a space,
  a home space, the main machine's home space). On each run of the time rule, while its coordinator is idle,
  Shepherdr sends it one fixed prompt in its own session: go through its HEARTBEAT.md (its standing checklist in plain
  words, in the prompt itself, so a coordinator on another machine has it too; edited in Settings → Autopilot or by
  the agent with `shepherdr heartbeat set`; kept in `~/.shepherdr/heartbeat` on the main machine) and act on what needs
  it, or reply only `<no-reply>`. The chat shows none of the prompt and none of those words: each heartbeat and each Run
  now leaves one quiet line instead, why it came and, when it answered with nothing, that there was nothing to report
  ("Autopilot woke · on schedule · nothing to report"), so a quiet night is never mistaken for a broken heartbeat. Never
  a card and never an alert: it stays in that chat. A wake that did something shows its own reply after that line, and
  news that wakes the coordinator at once has its card as ever. A busy coordinator gets it once its
  turn is over; none while its HEARTBEAT.md is empty and no news waits. News its event rules name wakes the coordinator
  at once, so a news card gets its reply right after it; other news waits and comes with the next heartbeat (quiet
  nights: a time rule within the day's hours, and only what can't wait as its events).
- **A heartbeat with nothing to act on is skipped**: no coordinator turn (a model call and a CLI start), one quiet line
  instead, so a quiet night is never taken for a broken heartbeat. A space's scheduled heartbeat is skipped when all of
  these hold: no news waiting for it, no task of the space queued or held, none needing you (a question, a start that
  went wrong), no start of its own that went wrong, this machine under its alert limits, and no Ready task whose brief
  says it merges on its own still unmerged ten minutes after it reported. Any of them alone wakes it as ever, and a
  home space is woken every time (its machine watch is its own). A checklist with a line of its own that says **(wake me
  anyway)** is woken at every heartbeat, a watchdog of its own: that is the way to keep one (a line that only tells you
  about it is not asking). Run now never skips. The `shepherdr heartbeat`
  command says whether the next wake would be skipped.
- **Run now** is that heartbeat on your word: beside the Autopilot pill at the top of the space's chat, at the top of
  Settings → Autopilot, and `shepherdr heartbeat run [<space>]`. One wake per tap, refused while a wake already waits or
  runs (the button says Queued or Waking then); a tap while its coordinator is busy waits for its turn, so two taps never
  run two wakes at once. It is offered only while that space is on Autopilot and its herdr answers, and it is refused when
  there would be nothing to go through (an empty HEARTBEAT.md and no news waiting), so a tap never spends a turn on
  nothing. A wake takes the checklist and the news that waited, as a scheduled heartbeat does. The next scheduled
  heartbeat counts from it, and it is never offered for another machine's space: that machine wakes its own.
- Automations are cron jobs for tasks: a space's task template (title, brief, agent) and its trigger: a time rule,
  events of its own space (or the space a rule names), or both. Each run adds a new task with a fresh agent; none runs
  in the coordinator's chat. Only agents add or change them (`shepherdr automation`), when you ask a coordinator in the
  chat. They list at the bottom of the space's tasks, paused ones too, each with its trigger in words, its next runs
  and its last runs: run it now, pause or remove it there. Automations from before triggers (`daily 9:00`, cron,
  `--when merged`) became time and event rules once.
