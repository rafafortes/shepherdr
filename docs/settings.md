# Settings

- Settings (sidebar, or `,` on a desktop) holds the few app settings, in two groups. What agents are told: How tasks
  work, only words in each new brief's Settings block (review, the Reviewer a brief suggests, Must fix, Review rounds,
  merge), each row offering its exact line under Brief wording. How Shepherdr runs: the agent, model and effort tasks and
  coordinators start with (model:
  every model the CLI reports, searched once the list is long, the ones you pinned or picked last first; an id or alias,
  or default for the CLI's own; effort: default, lowest, low, medium, high, xhigh or max, each CLI taking it its own
  way, and in words on screen — Extra high for xhigh) and the backup agents that take over when a task's or a
  coordinator's agent can't go on, whether one of those is told when its primary answers again, when Done tasks archive
  themselves, Autopilot's heartbeat (its trigger) and checklist, the time zone of every schedule, each machine's limits, each space's cap on its working tasks and the most agents at once per provider or model, the host names the app answers to (`app.hosts`), the idle browser, idle agents, dictation, Notifications
  and Voice. Notifications gathers scoped delivery rules and device enrolment; device delivery is Everywhere. Space menus still offer Notify. Its
  defaults are set Everywhere, for a machine or for a space (`shepherdr set <key> <value> [--machine | --space NAME]`, from any machine);
  the most specific one set wins. Editing above the content names the scope; its searchable hierarchy handles many machines and spaces. Values set here are highlighted, with their inherited value, source and Reset beside them. And, kept on each device, its Appearance: System (the device's own light
  or dark), Light or Dark, set before the first paint, with the browser's bar and artifacts following it. A phone
  lists the sections in groups, as iOS's Settings does, and opens one over the list; a wider screen keeps the list
  down its side.
- **The tasks already created** (`task.agent`, `task.model`, `task.effort`, and the backups `task.fallback…`, `backup.model`,
  `backup.effort`, `task.fallback<n>…`). A task's CLI, model and effort are fixed when it is added, so a change here reaches
  the tasks added after it. Right after you save one, Settings asks **Apply to the tasks already created?** when a waiting
  task would change, with what it would do: "2 waiting tasks of herdr-projects (queued, To do, scheduled) start on pi (high)
  when their turn comes. Running tasks keep their agent." **Apply to 2 tasks** sets each waiting task's worker the way Start
  with… does (for that task alone; it stays in line as it is, and one whose agent already sits in its worktree is restarted
  on the new worker at its go). **Only new tasks** changes nothing. With no waiting task that would change, nothing is asked.
  The result (how many changed, how many were already on it) stays in the dialog until you press Done.
  - **Backups.** A waiting task reads the task chain's backups from Settings when it starts or falls back, so a change of
    one reaches every waiting task of its space at once. Only a task with backups of its own (`task add --set`) keeps them:
    the question says how many, and **Apply** drops their own so they take Settings like the rest. When every waiting task
    reads Settings already, the question says so and offers only **Done**.
  - **Which tasks.** Waiting means queued (after others, or held for room), To do and scheduled. Running, asking, ready,
    merging, done and archived tasks keep what they run on, and so does one already on the new worker. A scheduled task
    with no CLI of its own takes Settings when it starts, so it needs nothing; one the way back is starting again starts
    on what Settings name for its role, too.
  - **Which spaces.** A change of a space's own setting reaches that space's waiting tasks. A change at Everywhere or this
    machine reaches the waiting tasks of every space of this machine that does not set that key itself: a space with its
    own setting keeps it, and the dialog says which ones ("gtm keeps its own setting."). Tasks of the home space are not
    among them.
  - **Chosen at task add.** A task whose CLI, model or effort a coordinator set with `task add --agent`, `--model` or
    `--effort` changes too, and the dialog counts those apart ("1 of them was given its own worker when added, and changes
    too"). Once changed it runs on Settings like the others.
  - **From the command.** `shepherdr set task.model <model> --space NAME --apply-waiting` (also `task.agent` and `task.effort`, with
    `--machine`, or Everywhere without `--space`) makes the same change and says in one line what it did, with the same counts.
    Without `--apply-waiting` nothing waiting moves.
  - **Extra CLI flags** (`tasks.claude_flags`, `tasks.codex_flags`, `tasks.pi_flags`, `tasks.opencode_flags`,
    `tasks.agy_flags`): one row per agent CLI, extra launch flags for that CLI's task agents as you'd type them
    (`--advisor opus` for Claude Code, `--search` for Codex). Only flags that CLI really offers are accepted (its own
    `--help` is checked) and none Shepherdr sets itself (model, effort, permissions, session, settings, print mode);
    a refusal says why. A task can set its own with `task add --flags="--advisor opus"` or `--set flags=...`, validated
    against the CLI that task runs. "none" means no extra flags, an empty value inherits the level above. Flags belong
    to one CLI: after a switch to another, the old CLI's flags are dropped and the server log says so. The brief's
    Agent line names the flags that will be passed.
  - **Instruction files** (`tasks.contextFiles`, `all`, `worktree` or `project`, default `all`): which `AGENTS.md` and
    `CLAUDE.md` files a task's agent reads. Agent CLIs look for them in their working directory and in every folder above
    it, and a task's worktree usually sits under your home folder, so with `all` every task agent also reads whatever you
    keep there (a long manual about your machine, say) next to the repository's own file, and starts that much larger.
    `worktree` keeps a task agent to its worktree's own files, its CLI's user-level instructions (Claude Code's user
    memory, pi's agent-directory `AGENTS.md`) and Shepherdr's task instructions, and nothing from the folders above.
    `project` is `worktree` without the CLI's user-level instructions: the worktree's own files and Shepherdr's task
    instructions only. It is set Everywhere, per machine or per space like the rows above, applies to task agents only
    (coordinators and the headless reviewer and advisor runs are unchanged) and is used at the next start or restart: a
    running agent is not touched, and a change of it is not offered as a restart, as a change of the agent's model is. How
    each CLI is kept to it:
    - **Claude Code**: the settings file Shepherdr passes with `--settings` carries `claudeMdExcludes`, listing every
      `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.claude/AGENTS.md` and `.claude/rules/**` of
      every folder above the worktree (and above where it really is, when its path goes through a link). With `worktree`
      its user memory in its config folder (`CLAUDE_CONFIG_DIR`, else `~/.claude`) is never listed. With `project` the
      config folder's `CLAUDE.md` and `rules/**` are listed too, by the folder as it is written and where it really is,
      so the user memory, what it imports with `@` and the user-level rules do not load. Claude Code applies
      `claudeMdExcludes` to its user, project and local memory (its settings schema says so), and this was checked on
      2.1.333 with a stand-in model server: a request carried a user memory, the file it imports and a user rule when
      none was listed, and none of the three, with the project's own `CLAUDE.md`, when they were. Its auto memory and an
      organization's managed policy are not instruction files in that sense and stay. Your own `claudeMdExcludes` still
      apply.
    - **pi**: `--no-context-files`, which also drops pi's agent-directory file, so Shepherdr puts back what pi would
      have kept in the prompt file it appends: with `worktree` its agent-directory `AGENTS.md`, then the worktree's own
      `AGENTS.override.md`, `AGENTS.md` or `CLAUDE.md` (the first one it finds); with `project` only the worktree's own. A
      `--no-context-files` of your own in the pi flags row means none at all: nothing is put back.
    - **Codex** and **Antigravity**: unchanged at every level. Codex reads from its project root (the folder with a
      `.git`, which a worktree has) down and never above it, and Antigravity from where it starts to the repository root
      and stops there, so they never read the folders above a worktree.
    - **OpenCode**: unchanged, and the setting does not reach it. It reads every folder from its working directory up to
      your home folder, and has no flag, setting or environment variable that stops that (`OPENCODE_DISABLE_CLAUDE_CODE`
      only drops the `CLAUDE.md` files, not `AGENTS.md`). A task agent on OpenCode still gets what the folders above its
      worktree hold, up to your home folder.
  - **Host rules file** (`tasks.hostRules`, the absolute path of a text file; empty or `none`: no file): with
    `worktree` or `project`, the file's text is read at each start and added to the end of the task agent's instructions
    on Claude Code and pi, so a short digest of your own rules can stand in for the folders above its worktree. The other
    CLIs don't get it: Codex and Antigravity never read those folders (Antigravity keeps its own global rules), and
    OpenCode still reads them, so the digest would only repeat them. It is a setting, not a
    file of the repository: the path stays in `~/.shepherdr`. A file that is missing, unreadable or empty is logged
    once, and the agent starts without it. With `all` the file is not read. `shepherdr set tasks.contextFiles worktree`
    and `shepherdr set tasks.hostRules /home/you/host-rules.md` set them Everywhere; add `--space NAME` to give one
    space its own, such as `shepherdr set tasks.contextFiles all --space NAME` for one that wants the old start. The
    [Private instructions](#private-instructions) of the task agents deliver text the same way, from Settings itself.
  - **By model** (`tasks.contextFilesByModel` and `tasks.hostRulesByModel`, empty by default): the same two
    choices for some models, so a model that does better with fewer instructions (a small local one, say) can be kept to
    its project while the rest keep the plain setting. Settings → Agents shows each as a list: pick a CLI, then a provider
    or model (or a whole CLI/provider), and set its value; entries already in the list are left out of the pickers. For
    **Instruction files by model** the value is the level (`All files`, `Worktree`, `Project`), changeable in place. For
    **Host rules file by model** the value is the absolute path of a text file (or **No file**), typed per entry. Each
    entry can be removed. The stored text is a comma-separated list of `pattern=value` entries, the patterns written as in
    [Most agents at once](#models) (`models.maxAtOnce`): a provider (`pi.spark`, every model of pi's `spark` provider;
    `claude`, every Claude Code model) or one model (`pi.spark/inkling-2-mini-tf-v3`, `claude/claude-opus-5-5`), in
    lowercase. Name pi's and OpenCode's providers after a dot (`pi.spark`, `opencode.opencode-go`): `pi` or `opencode`
    alone covers no model of a provider, and, unlike in `models.maxAtOnce`, is not rewritten. The value of
    `tasks.contextFilesByModel` is `all`, `worktree` or `project`; the value of `tasks.hostRulesByModel` is the absolute
    path of a text file (no comma in it; a later `=` is part of it) or `none`, no file for those models even where the
    plain setting names one. `shepherdr set tasks.contextFilesByModel "pi.spark/inkling-2-mini-tf-v3=project"` and
    `shepherdr set tasks.hostRulesByModel "pi.spark/inkling-2-mini-tf-v3=/home/you/task-safety-rules.md"` give that one
    model the project level and its own rules file; `pi.spark=project, claude=worktree` covers a provider and a CLI. A
    value that cannot be read is shown with the reason and can be fixed or cleared.
    - **Which entry wins.** The model the task's agent starts on picks it, at every start and restart: its own model's
      entry, else its provider's, else the plain setting (`tasks.contextFiles`, `tasks.hostRules`). So a restart on another
      model, or a backup that takes over on another model, reads that model's entries and not its predecessor's. The two
      texts are independent: a model can have a level and no file entry, and it then reads the plain file (which is read
      only at `worktree` and `project`).
    - **Levels.** Each text is set Everywhere, per machine or per space; the most specific level that sets one is the one
      read, as a whole (as `models.maxAtOnce` does): a space's own text replaces the machine's and Everywhere's, and
      `shepherdr set tasks.contextFilesByModel off --space NAME` gives that space no entries of its own. A text is
      checked when it is set: a bad level, a relative path, an entry without `=`, a pattern given twice or past 200
      entries is refused with the reason.
    - **Used at the next start or restart**, like the plain settings: a running agent is not touched, and the change is
      not offered as a restart of its own. Coordinators and the headless reviewer and advisor runs are unchanged, and the
      CLIs the plain settings do not reach (Codex, Antigravity, OpenCode) take the entry's level the same way and get no
      digest.
- **Coordinators** (`coordinator.agent`, `coordinator.model`, `coordinator.effort`): the CLI, model and effort a new
  coordinator starts with, set and inherited the same way as the tasks' three. Its backup's own pair sits under
  Coordinators in [Backup agents](#backup-agents).
- **Highest priority a coordinator may set** (`coordinator.maxPriority`, `critical` by default; `high` or `normal`;
  Settings → Agents → Coordinators, at Everywhere, a machine or a space, read at the coordinator's own space): the highest
  [priority](tasks.md) a coordinator gives a task by itself, with `shepherdr task priority` or `task add --priority=`. It is
  enforced in code, not asked of the coordinator in words: above the limit the command is refused, saying what the limit is
  and that you can raise the task yourself or the limit. `critical` lets it use all three priorities, `high` keeps
  `critical` for you, `normal` lets it raise nothing. Lowering a task's priority is always allowed, and you are never
  limited, in the app or in a terminal. A coordinator never sets this key itself: `shepherdr set` and `unset` on it are
  refused for every coordinator's chat and every task's agent.
- **The reviewer of the tasks already created** (`reviewer.agent`, `reviewer.model`, `reviewer.effort`, and the backup reviewers'
  keys, `reviewer.fallback…`). A task's reviewer is written into its brief when it is added, in the Reviewer line of its Settings
  block, so the same question follows a change of Settings' reviewer. Right after you save one, Settings asks **Apply to the
  tasks already created?** when a task would change, with what it would do: "2 waiting tasks of lyvora-site (queued, To do,
  scheduled) are reviewed by pi (opencode-go/…) when their turn comes. 1 started task of lyvora-site (working, waiting on you,
  ready) is reviewed by pi (opencode-go/…) from its next review round." **Apply to 3 tasks** rewrites the Reviewer line of each
  one's brief (the words above the block, and its other lines, stay as they are), so a waiting task is reviewed by the new
  reviewer, and its backups too, when its turn comes, and a started one from its next round. **Only new tasks** changes nothing.
  - **Which tasks, and which spaces.** Every task that is not done: queued, To do and scheduled ones, and the started ones —
    working, asking, ready, merging — too (since 2026-11-14; until then they kept the reviewer of their brief). Nothing is sent
    to a started task's agent: its next `shepherdr review` names the reviewer that round runs with, and a round already counted
    ends on the one it had. Done and archived tasks keep theirs. A space's own setting for the key that changed is kept when the
    change is Everywhere or this machine's, and the dialog says which spaces keep theirs. A task agent's change still reaches
    only the waiting tasks: a started one goes on with the agent it has, until you restart it.
  - **A task whose agent already has its brief.** A To do task, or a held one that had started before, is not started by the change.
    Its agent reads its brief once, so the new Reviewer line reaches it with its go, or with the first message written to it, or
    on a restart: "Your reviewer changed while you waited; your brief's Settings block now says: …". Until then its chat says
    "Reviewed by pi: its agent is told at its go".
  - **A scheduled task** builds its brief at its time from Settings, so it follows Settings like the others, and a reviewer its
    coordinator gave it with `task add --reviewer` goes too (counted apart: "1 of them had a reviewer of its own from task add, and
    changes too"). **Chosen at task add:** a reviewer a coordinator set with `task add --reviewer`, `--reviewer-model` or
    `--reviewer-effort` changes too, and then runs on Settings like the others.
  - **From the command.** `shepherdr set reviewer.model <id> --space NAME --apply-waiting` (any reviewer key, `--machine`, or Everywhere
    without `--space`) says in one line what it did, in the same words.
- A reviewer has a backup, for the case where it cannot run at all. Settings → How tasks work → Reviewer → Backup
  reviewer (`reviewer.fallback`, off until you set one) names a second reviewer CLI; `reviewer.fallbackModel` and
  `reviewer.fallbackEffort` are its model and effort, its own keys so that neither reviewer replaces the other. When
  it is set, the brief's Reviewer line ends with it: “If that reviewer cannot run at all (out of allowance, signed
  out, its model is gone), review with … instead for that round only, and say in your summary that you did; every
  round asks that reviewer first again.” So a reviewer goes back to its primary by itself, the next round after it
  answers again. It is still one reviewer a round, run by the task's agent as `<task-id>/Reviewer`; it never changes what a review means (findings, the bar, the
  rounds), and it is never a second opinion after findings. With it off (the default) the line reads exactly as before.
  Like the rest, it is set Everywhere, for a machine or for a space (the most specific one set wins), and for one task
  by its coordinator (`task add --set reviewer.fallback=pi`), which wins for that task.
- Merge gate, Merge pre-flight and Merge train (How tasks work, `merge.gate`, `merge.preflight` and `merge.train`), per
  space like the rest. The gate is a
  command every merge must pass (exit 0) before its change goes into its base, whether the merge is made here or through
  the space's pull request. The pre-flight (a command, off by default, needing a gate set) is the gate's cheap first
  look, a lint or a static check of seconds: it runs when a merge is asked for, before the merge takes its place in line,
  and refuses a faulty change at once, and it looks at a merge train's stack when the train forms, taking out the car
  that fails; it gets `SHEPHERDR_PREFLIGHT=1` besides the gate's environment, never replaces the gate, and like it is a
  command only this machine's shell (or the Settings page's own proof) may write. The train (2 to 8, the most merges one takes, the head included; off by default) lets the
  first merges in line go in together on one gate run, each as its own commit; a refused train is searched by halves, so
  the merges that are fine still go in together. It needs a gate set and works only for merges made here, not through a
  GitHub pull request. Off means one at a time. What each row does is in
  [tasks](tasks.md).
- **Base branch** (`space.base`, a space's Repository section): the branch new tasks of that space start from and merge
  into; tasks already created keep their target. [Spaces](spaces.md) says how it is set.
- **Max tasks of this space working at once** (`space.maxTasks`, the Space section; No cap by default, or 0 to 200) caps how
  many of one space's tasks work on this machine at once. **0 starts none**: every task of that space is held, as `<space> is
  set to 0 tasks`, and another space's tasks start as before. No cap is not 0: it is unlimited within the machine's limit. It works together with the machine's own limit (Machine → Max
  tasks working at once, `machine.maxTasks`): a task starts only when the machine has a free slot and its space is under
  its cap, so the caps never add up past the machine's limit. No cap means only the machine's limit. Set it Everywhere, for
  a machine or for a space; the most specific one set wins, as for the rest. For example, a machine at 9 tasks at once
  with `lyvora-app` at 6 and `product-intel` at 2 (`shepherdr set machine.maxTasks 9 --machine`, `shepherdr set
  space.maxTasks 6 --space lyvora-app`, `shepherdr set space.maxTasks 2 --space product-intel`): lyvora-app may have 6 of
  its tasks working, product-intel 2, and a space with no cap of its own only has the machine's limit left, never more
  than 9 in all. A held task of a space at its cap reads `Waiting for a free slot of <space>` and the other spaces'
  tasks start past it; a first in line does not pass the cap either, and the way back honours it too. What waits and
  why is in [tasks](tasks.md) and [machines](machines.md).
- **Priority order of this space** (`space.priority`, the Space section; off by default, or a whole number from 1 to 200)
   orders the tasks of this machine's spaces when they wait for something they share: room on the machine (slots, load,
   pressure, spacing) or a free reviewer. **1 is first**, then 2, and so on. It holds for every start Shepherdr makes by
   itself, not only among the tasks already waiting: a task added while the machine has room, one whose `--after` tasks
   just finished, one whose time came or that got a go joins the line (held as `Waiting for its turn`) instead of passing
   it, and `machine.startEvery` spaces those starts out too. A space with no number comes after every
   numbered space; two spaces with the same number, or with none, are told apart by how long their tasks have waited,
   exactly as before. With nothing set the line is by age, as before; what changes even so is that a task arriving now
   joins it instead of passing it, and a held row still names what is ahead of it. Set it at one space only, with
   `shepherdr set space.priority 1 --space lyvora-app`; `shepherdr unset space.priority --space lyvora-app` clears it, `shepherdr show --space NAME`
   lists it with where it comes from, `shepherdr space list` shows this machine's spaces in order and `shepherdr status`
   says the order in one line. There is no Everywhere or machine value: an order is only between the spaces of one machine.
   The order is **strict**: while the first space has a task that can start, no later space starts one. Its own **Max
   tasks** cap is what leaves room for the others — with lyvora-app first and `space.maxTasks 2` for it, the other spaces
   start their tasks once lyvora-app has two working. A first space at its cap, or whose model is full, does not stop
   the others: `release()` steps over a task waiting for its own space or model. A task marked first in line
   (`shepherdr task priority`) still goes ahead of every space, and `--after` chains, the merge train and `space.maxTasks`
   are unchanged. It stops or pauses no running task. A held task's row names what is truly ahead of it: how many tasks
   that could start, and in which spaces (`Waiting for the machine · 4 ahead, of lyvora-app and lyvora-site`), and
   nothing when its turn is next. The home space holds no tasks of its own, so it has no place in this order, and
   `shepherdr set space.priority` refuses it: only a repo's space waits in the line.
- **Most agents at once per provider or per model** (`models.maxAtOnce`, the Machine section, under Max tasks working at
  once; no entry by default, which is no cap) caps how many of this machine's agents run on one provider or one model. It is a text, one entry
  per pattern: `pi.spark=4, pi.radeon=1` caps every model of pi's `spark` provider at 4 and every model of its `radeon`
  provider at 1, and `claude/claude-opus-5-5=2` caps one model. A key starts with its harness, named as the screens group
  them (`claude`, `codex`, `pi`, `opencode`, `agy`). pi and OpenCode run several providers, so their keys add the provider
  after a dot: `pi.spark` (its model is `pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold`), `pi.anthropic` (pi's Anthropic
  API), `opencode.opencode-go` (OpenCode's Go plan). A single-account CLI uses its own name alone: `claude` for Claude
  Code's models, `codex` for Codex's, `agy` for Antigravity's. Each such row has its own limit, usage, quota and run-outs:
  pi's Anthropic API and Claude Code's subscription share none of them. The DGX Spark takes four requests at once, so
  `pi.spark=4` is the cap that keeps Shepherdr from sending it a fifth. It is edited on Limits & usage, and beside each
  entry of a chain in the Routing table's editor (below). It has
  **two scopes, both applied** (Settings → Space, next to Max tasks of this space working at once; Everywhere, this machine,
  or one space). The machine's total is the value at this machine or Everywhere: it counts every space's runs together.
  A space's value is its **sub-limit**: its own runs only, inside the machine's total, and it never replaces the total
  (a space with no value of its own reads the machine's, the same entries). `pi.spark=4` at the machine and `pi.spark=2` for
  `lyvora-app` means the Spark takes at most four in all, and lyvora-app at most two of them. Both apply to every run at
  that space, so the lower binds what runs: the chain editor shows the lower of the two beside each entry a model holds,
  and says the other's number in its tip ("pi · spark=4 at Everywhere also applies."). Off for a space is no
  sub-limit of its own; the total still holds for it. Its text is checked when
  it is set: a pattern is a provider or a model key in lowercase, a number from 0 to 200 is needed, a pattern may not
  repeat, and at most 200 entries (a refusal says which). Values are kept as written, lowercased.
  The old names are still accepted and written in the new form: `spark=4` becomes `pi.spark=4` (and `opencode.spark=4` too
  where OpenCode lists that provider's models), `anthropic=2` becomes `claude=2` (plus `pi.anthropic=2` and
  `opencode.anthropic=2` where those harnesses offer Anthropic models), `openai=1` becomes `codex=1`, and
  `anthropic/claude-opus-5-5=2` becomes `claude/claude-opus-5-5=2`. An entry already written in the new form wins over a
  converted one, and a note says what was kept (`Kept as …`). Settings, profiles and usage saved before the harness keys
  were converted once: each text is written in the new form and logged (`shepherdr: models.maxAtOnce at <level> "<old>" is
  kept as "<new>"`), and the usage is read again from the agents' logs (the last 35 days, as before).
  - **The three choices, for every limit.** Each limit editor (Settings' Machine and Space rows, the Limits cells and bulk
    dialogs, a model's cap cell in Models → Summary) offers three separate choices, never one number that stands for two:
    **No cap** (unlimited: no entry, or `off` for a task count; the cell reads `no cap`, faint), **Blocked · 0 allowed** (`0`;
    for a task count **0 · starts none**; the cell reads `blocked · 0 allowed` in the warning colour), and **Limit** with its
    number from 1 to 200 (the number is saved when you leave it). Choosing No cap at a level takes that level's own entry out:
    the level above's value then applies, or none where nothing sets it. The profiles keep 0 as a value of its own, distinct
    from unset (`shepherdr profile save` and apply round-trip it).
  - **A model never above its provider.** A provider's limit holds every model of it, so a model's own limit above its
    provider's at the same level would never be reached. Saving keeps them fitted, whichever changed: a provider set to 2
    lowers its models' own 3 to 2, and a model set to 5 under a provider of 2 is saved as 2. The cap editor says it before
    you save (`Saving lowers pi · spark/qwen… from 3 to 2 (pi · spark allows 2 at once).`), and `shepherdr set` after the value. A
    provider that is blocked (0) lowers nothing: its models keep their own numbers for when it is unblocked. A space's
    sub-limit is its own level, and is not changed by the machine's.
  - **A model's own entry wins over a broader 0.** Each level's entries are read together: a model's own entry holds it at that
    level, over a broader one that also covers it (its CLI's or its provider's), so `claude=0, claude/claude-haiku-5-5=1`
    at one level blocks Claude Code's other models and lets Haiku start there. A 0 set at the machine still blocks a model
    whatever a space sets, as before (the machine's total holds every space).
  - **Unblocking where it shows.** Wherever a model, a CLI or a provider is shown as blocked, the mark is a control: a chain
    step (Settings → Models → Routing, Priority), a cap row (Summary, Limits & usage, a space's sub-limit), a model in
    Available models, a held task in the Queue, a warning in the Summary, and the restart sheet's model room. It says which
    entry blocks it and at which level (Everywhere, this machine or a space), and **Unblock** writes a number from 1 to 200
    for it at that level, with the cap editors' own write: the other entries stay as they are, and the mark goes at once.
    Where a broader entry does it, the same control gives the model its own entry there, which holds over it; where only
    the broader block may change, it says so instead. Setting the caps stays the human's: a coordinator's chat and a task's
    agent never write an Unblock.
  - **What 0 means, by role.** Blocked (0) is a model that **nothing starts on**, in any role, and it is never waited for:
    a blocked model does not come back by waiting, only when its limit changes. Running agents on it keep running (they are
    never stopped), and only the new starts avoid it. A model's entry at a space blocks it for that space only; at the
    machine (or Everywhere) it blocks it for every space.
    - **Tasks.** A task starts on the first model of its chain that is not blocked and has room. Every model it may use blocked:
      it is held with `every model it may use is blocked (0 allowed): change its agent or a limit`, its row reads `Blocked: every
      model it may use is 0 allowed`, and it starts only once a limit changes (Settings are read again at each look and at each
      change). Full ones and blocked ones together: it waits for the full ones only.
    - **Coordinators.** A blocked model is never used, not even while the others are full. A coordinator whose every model is blocked does
      not start: its chat gets the card `Not started: every model it may use is blocked (0 allowed): change its agent or a limit
      in Settings → Limits.`, and a relaunch or a start by hand on a blocked model is refused the same way. A takeover skips the
      blocked backups; with every backup blocked it does not take over.
    - **The advisor.** Its blocked models are skipped. With every model blocked the question is not sent to the advisor, and its
      card says `The advisor is blocked by the limits: every model it may use is blocked (0 allowed): change its agent or a limit
      in Settings → Limits.`
    - **Reviews.** A blocked reviewer is skipped for its backup. With every reviewer blocked the round is not counted and nothing
      waits: the answer says `No reviewer may run under the limits: every reviewer <task> may use is blocked (0 allowed).` and the
      agent says so in its summary and reports without that review (see [the agent's skill](../skill/shepherdr-agent/SKILL.md)).
    - **The way back.** A cut-off or cap-started agent is never moved back to a blocked primary: it stays on its backup until
      the primary is not blocked and has room.
  - **Machine and space task counts.** `machine.maxTasks` and `space.maxTasks` at 0 start no task on the machine, or in the
    space: the held line says `this machine is set to 0 tasks` or `<space> is set to 0 tasks`. Off is no cap of its own.
  - **Warnings** (Models → Summary). A role every model of which is blocked in a space: `Tasks in <space> can never start: every
    model is blocked.`, with a Change… to the blocked cell. A provider or a model blocked while agents still run on it is a note:
    they keep running, and nothing new starts on it.
  - **What it holds.** A task whose agent would run on a capped model waits as Queued, held for a free slot of it (`Waiting
    for a free slot of pi · spark (4 of 4 at once)`), and the other tasks start past it; the held ones start in turn as the
    model frees up. A model's own entry sets its limit, and the provider's entry still holds the provider's total: with
    `pi.spark=4` and `pi.spark/qwen…=2`, the qwen model has at most 2 of its own, and the Spark at most 4 in all, whatever the
    mix. A first in line passes neither.
  - **What counts.** The agents of this machine that hold a slot now (its working, starting or waiting-on-you tasks, as the
    machine's own limit counts them), each on the model its agent runs (its live agent's model, else the model it starts
    on); every task's agent at work right now, whatever its task's step (one that reported and was given more to do, one
    rebasing its merge, one queued after another), until its task is done; this machine's coordinators that are working on
    a model right now; a start or a switch on its way, on the model it goes to, from the moment it is chosen (so two
    starts, or two cut-offs, a moment apart never both take the last slot); and the advisor's headless runs while each one
    runs (a slot of the model it runs on, held for the whole run and given back when it ends, even on a failure). A merge
    waiting in line or in its gate holds no slot, so it counts nothing (its agent waits on Shepherdr, not on its model). A round's reviewer counts while the round runs, whether it
    is in a herdr pane or headless: a lease from `shepherdr review <id>` that a pane round frees itself and a headless one
    holds until `shepherdr review <id> --done` (see [tasks](tasks.md)). **Not counted yet:**
    any request that comes from outside Shepherdr (another app or a script on the same server): Shepherdr cannot see
    those, so a server that serves them too needs a lower cap than its own work alone would.
  - **Where a task starts.** A task starts on the first harness of its chain that is not out and has room under every entry
    that covers it: its own agent first, then its backups in the order its coordinator's `--set` keeps them (Settings'
    `task.fallback…` otherwise). A primary at its cap starts the task on Backup 1 (a card in its chat: `Started on Codex:
    pi · spark is at its limit (1 of 1 at once)`), and the agent is told it runs on a backup with the same brief. Once started,
    it stays on that backup while it works; when it goes idle and its primary has room (and backup.watchReturn is go
    back), it goes back to its primary, as the way back does. Every harness full or out: the task is held, its row naming
    the chain (its row, short: `Waiting: pi · spark 1/1 · codex out`; the row's title and its card name each harness in words, `Codex (default)`, `pi · spark/…`), and release starts it on the first that frees.
    A cut-off task's takeover skips the full backups, and waits for one with room the same way.
  - **Coordinators wait like tasks.** A coordinator's first start takes the first harness of its chain with room. When every
    one is full or out it does not start, never past a cap and never on a provider that is out: its chat says `Not started
    yet: every model it may use is full or out: … It starts once one has room.` (one card for the whole wait), what is
    written to it meanwhile waits, and the way back's pass (every minute) starts it on the first of its chain with room. A
    coordinator's backup takeover takes the first backup with room; when every one is full or out it waits the same way
    (the cut-off card says `Its backup waits for room: …; it takes over once one has room`), and the pass takes the backup
    over once one has room, unless its primary answered first and the way back took it there, or you restarted it. Those
    waits are kept in `~/.shepherdr/cap-waits.json`, so a restart of Shepherdr keeps them. Working coordinators count toward
    the caps while they work. A coordinator a cap started on a backup goes back to its primary the same way as a task.
  - **Restarts and relaunches.** Every new run of an agent obeys the caps, not only a first start: a restart by hand
    (⋯ → Restart agent…, `shepherdr restart`, `restart --all`) onto a full or blocked model is refused before anything is
    saved or stopped (`Not restarted: pi · spark is at its limit (4 of 4 at once): wait for a free slot, or pick another
    model.`), its own run aside (a restart on the model it already runs frees its own slot first). An agent that stopped is
    started again (the revive loop) once its model has room, the wait counting none of its tries; its chat says so once. One
    that is gone and gets a message is not started on a full model: what was written waits for it. The way back takes an
    agent to its primary only while the primary has room, a coordinator as a task, and leaves it for a later pass otherwise.
    A task whose agent is there already (a queued one's go, an answer) is judged on the model its agent runs, not its
    chain's first.
  - **Where it is read.** Models → Summary shows each provider and model row as `2 of 4 at once` (its cap, set here),
    `2 at once · no cap`, `1 at once · no cap of its own` (the provider's entry holds it), or `blocked · 0 allowed` (0); its
    cell sets the cap at this machine, Everywhere, or This space (a list of the spaces), with the three choices above. A space
    that sets its own sub-limit for the row shows it under the row as a line of its own: `lyvora-app: 1 of 2 at once`, the runs of
    that space it counts, or `lyvora-app: blocked · 0 allowed`; the line opens the editor at that space (No cap takes that
    space's value back). The line `shepherdr show` prints it as kept.
  - **From the command.** `shepherdr set models.maxAtOnce "pi.spark=4, pi.radeon=1" --machine` (or Everywhere without `--machine`).
    `shepherdr set models.maxAtOnce off --machine` gives this machine no cap at all, whatever Everywhere says, and
    `shepherdr unset models.maxAtOnce --machine` takes this machine's value away, back to Everywhere's. Profiles hold it
    with the limits.
- **Models kept for a priority** (`models.minPriority`, the Machine section, next to the caps): a text in the same syntax
  as `models.maxAtOnce`, each entry a provider or a model with `=high` or `=critical`: `claude/claude-haiku-5-5=high` keeps
  Haiku 5.5 for High and Critical tasks, `pi.anthropic=critical` keeps every pi Anthropic model for Critical ones. A task
  below the level never starts, resumes or takes over on a kept model, so it runs on its next backup; a task whose every
  model is kept waits, and says why on its row. The rule is the human's: a coordinator's chat cannot set it, and a
  coordinator's task add that names a kept model for a lower task is refused. The Priority tab of Settings → Models writes
  it (its section, Kept for a priority); `shepherdr set models.minPriority "claude/claude-haiku-5-5=high" --machine`
  writes it from the command, and `shepherdr set models.minPriority off` lifts every entry. A bad level, a bad pattern
  or a pattern given twice is refused where it is set. [Models kept for a priority](#models-kept-for-a-priority) says
  what the rule does.
- **Model tiers** (`models.tiers`, the Machine section, under the kept models): each model is free, local, mid or top, and
  `shepherdr models catalog` shows it (`--tier free|local|mid|top` narrows the list to one). Nothing runs by a tier yet. The
  first rule that holds decides: an entry, a pattern matched against the whole model key (a `*` is any run of characters,
  `/` included), written `pattern=tier`; then local, a model of one of this machine's local servers (pi.spark, pi.radeon,
  pi.avell, pi.dell and LM Studio); then free, a price of 0 or a `-free` / `:free` name; then a known price, mid up to $6 of
  output per million tokens and top above it. A model none of them gives has no tier, and is never ranked by one. The
  default is `claude*/*haiku*=mid, claude*/*opus*=top, claude*/*fable*=top, claude*/*sonnet*=top`, because Claude Code's
  list names no price; `claude*` also matches an extra account such as `claude-ceo/claude-haiku-5-5`. An example:
  `shepherdr set models.tiers "opencode.opencode-go/*=mid, pi.spark/*=local" --machine`; `off` keeps no entry, so only the
  rules apply. It is set Everywhere or at this machine, never per space, and only by the human: a coordinator's chat and a
  task's agent cannot set it. A bad tier, a bad pattern or a pattern given twice is refused where it is set.
- **Model policy** (`models.policy`, `models.policy.admit`, `models.policy.order` and `models.policy.test`, the Machine section, under
  the tiers): the planner that proposes changes to the tasks' chain, and the human who applies them. [Model policy](#model-policy) says what it
  reads, proposes and writes.
- Secrets (How Shepherdr runs) holds the keys, tokens and passwords agents use, by name: add, replace and remove them
  in masked boxes, Everywhere, for a machine or for a space; the most specific one wins. An agent that needs one asks
  with `shepherdr secret ask NAME --why "…"`: its chat shows a masked box, and the agent is told by name once it is
  kept. Agents run commands with them (`shepherdr secret run NAME -- <command>`, which masks them in what the command prints) or write them to a file git ignores
  (`shepherdr secret env NAME --file .env`), and never see them in a chat, a terminal or a log. All of them are kept
  in one file on the main machine, readable by you only (`~/.shepherdr/vault.json`); a value goes to another machine
  only when an authenticated agent there uses one, over its SSH link. Agent credentials bind access to that agent’s
  own space and machine; loopback or a forwarded socket alone grants nothing. See [agent secret access](secrets.md)
  for provisioning and the upgrade steps for already-running agents.

- Interactive task, coordinator and backup chat choices require both runtime log discovery and a chat reader.
  Settings and Restart offer Claude Code, Codex, pi, OpenCode and Antigravity; other herdr CLIs are refused before a chat launch because
  their replies cannot be shown. Existing saved choices are kept, but an unsupported choice must be changed before
  launching again. Headless reviewer choices are separate; this does not add or prove support for other reviewers.

## How tasks work

The review and merge keys here are the Settings-block lines every new brief ends with; a coordinator can change one for
a single task with `task add --set` (see [the agent's skill](../skill/shepherdr-agent/SKILL.md)). Merge gate and Merge
train, above, are this section's other controls, and the Reviewer rows name the reviewer and its backups.

- **Review** (`brief.review`, on): whether a task's agent has its finished change reviewed by fresh eyes before it
  merges. Off leaves the review out of the brief.
- **Must fix** (`review.mustFix`, major): the least severity a reviewer's finding must have for the agent to fix it and
  review again — critical, major, minor or trivial.
- **Review rounds** (`review.rounds`, 3, from 1 to 10): how many rounds an agent runs at most, each counted when it calls
  `shepherdr review`: the number you asked for, never more. Once they are used the agent fixes what the last round found
  at or above Must fix and says ready; Shepherdr notes in the task's Facts and on its card that the last fix was not
  reviewed again. Only you add a round, through the task's coordinator (`shepherdr task review-more`, one at most). A round
  whose reviewer reviewed nothing (it errored, was cut off or wrote nothing) is given back, up to twice for one task.
- **Merge** (`brief.merge`, on its own): when its agent merges — on its own once its quick checks pass, waiting only
  for the checks its base branch requires (a red or running optional check does not hold it; GitHub still enforces
  approvals and its merge queue), after all of GitHub's checks, or ask me first. `shepherdr checks` always waits for
  all of them, whichever choice is set. When GitHub cannot say which checks the base requires, all of them count,
  including ones still running.

## Autopilot

On Autopilot a coordinator works on its own within what you asked for and asks you when unsure.

- **Heartbeat** (`heartbeat.when`, every 30 minutes): when its coordinator goes through its checklist. **Wakes at once
  on** (`heartbeat.on`, all news) names the news that wakes it immediately; the rest waits for the heartbeat. A space's
  heartbeat is skipped while its state gives it nothing to act on (no news waiting, no task queued, held or needing
  you, a quiet machine): one quiet line in its chat instead of a turn. A limit such as 5 new tasks a day is words in
  the checklist. Heartbeats use the time zone set in Settings → Time zone.
- **Checklist**: a space's own HEARTBEAT.md, a file rather than a value inherited from a level above it;
  [Autopilot](autopilot.md) says what goes in it and how the coordinator reads it.

## Tasks

- **Archive Done after** (`tasks.archiveAfter`, 7 days, from 1 to 3650 days or off): a Done task moves to its place's
  Archived list this long after it finishes. Off keeps it where it is.
- **Remove kept work after** (`tasks.keptExpiry`, off, from 1 to 3650 days or off): a Done task whose worktree or branch
  still holds uncommitted or unmerged work is named in this space's news once a week. Set this to remove that work this
  long after it was kept, saying so in news. Off keeps today's remind-only behaviour; work a task was written to after
  it was kept is never removed.
- **Remove chat files after** (`tasks.inboxKeep`, off, from 1 to 3650 days or off): when a task archives, attachments in
  its chat older than this are removed, and a removed picture or video says so in place of the tile. Off (the default)
  keeps the files until the task is deleted, which still removes its chat's files.

## Browser

- **Close idle browser after** (`browser.idleClose`, 10 minutes, from 1 to 1440 minutes or off): a task's shared browser
  closes after this long with no agent command and no one watching it in its Browser panel, so it stops using CPU.
  Sign-ins stay, and the next command or a look at the panel starts it again. Off keeps it open.

## Alerts and voice

- **Alerts on** (`alerts`): the devices enrolled for a place's pushes; it reads "No device yet" until one is added.
- **Notify** (`notify`): what a place's coordinator chat sends you — All, Needs me or Off — from its menu in the sidebar;
  tasks alert either way. [Spaces](spaces.md) has the detail.
- **Voice agent** (`voice.service`, ElevenLabs): the voice service set for a place; the same on every machine and space,
  set on Settings → Alerts and voice.

## OpenCode

OpenCode is a chat CLI like Claude Code, Codex and pi: Settings and Restart offer it, and its replies show in the chat.
It needs OpenCode 2.x.

- **Models.** A model id is `provider/model`, as `opencode models` lists it and `opencode run -m` takes it: `opencode/minimax-m3.1-flash-free`,
  `opencode-go/deepseek-v4.1-flash`, `nvidia/z-ai/glm-5.3-flash` (split at the first slash); Shepherdr's key for it adds the harness: `opencode.opencode-go/deepseek-v4.1-flash`. The menus list them grouped by
  provider, each named that way, as pi's are. Effort is the model's variant, in OpenCode's own words (`high`, `thinking`,
  `none`…), each for the models that have it; a model with none has no effort. A session with no model starts on OpenCode's
  own default (`opencode api model.default`), and that is the model it counts under.
- **Providers.** A call counts under its provider, as pi's do. `opencode-go` is the Go plan, and pi runs it too: the two are
  two rows (`pi · OpenCode Go`, `OpenCode · OpenCode Go`), each with its own cap, usage, quota and run-outs. The plan's estimate
  is one figure shown on both rows and warned about once ([Quotas](#quotas)). `opencode` is OpenCode Zen, whose free models
  have no quota (its row says so: "OpenCode Zen (free)"). `nvidia` is NVIDIA's API ("NVIDIA API"). `lmstudio` and `ollama` are
  local servers OpenCode has built in: local, like the Spark, with no quota. Another provider OpenCode adds shows its id in
  words until it has a name here (`amd-tokenlab` is "AMD TokenLab" and has one; an id with no name is title-cased, with the
  acronyms AI, AMD, API, GPU, LLM and NVIDIA in capitals).
- **Its errors.** OpenCode's own error types are read as they are: `provider.quota` is out of allowance (a plan's, or a
  free model's "usage limit"), unless the provider says it is a rate limit, which waits like one; `provider.auth` is signed
  out; `provider.rate-limit`, a timeout or a dropped connection wait and try again; `provider.no-route` is a model it does
  not have. A stop you make in its TUI (Esc, "Step interrupted") is not a cut-off: the task stays on its agent.
- **How it starts.** Shepherdr creates the session first, with `opencode api --standalone session.create`: the model
  and its variant, the agent's folder and, when the role's access is ask, permissions that ask before an edit, a shell,
  a web fetch, a folder outside the agent's, or a subagent. It puts the role's instructions in the session as its
  `shepherdr` instruction entry, then starts the TUI in the agent's herdr pane with `--standalone --session <id>`, and
  with `--auto` unless the access is ask. A resumed agent keeps its session; a changed model or effort is switched, and
  changed instructions are put again.
- **Why `--standalone`.** Each call and the TUI run a private OpenCode server, so the agent's shell commands are children
  of its pane and its `shepherdr` command is recognised as that agent's. Without it they run under OpenCode's shared
  background service, outside the pane.
- **The chat.** OpenCode keeps its sessions in a SQLite database, which Shepherdr opens read only. It copies each
  session's final rows into `<shepherdr home>/opencode/<session id>.jsonl`, and the chat reads that copy like the other
  CLIs' logs. A reply still streaming shows once it is complete.
- **Headless runs.** The advisor and the one-word probes run `opencode run --standalone --agent plan`, which leaves
  their session in OpenCode's history.
- **Free models.** OpenCode's free `opencode/*-free` models work, because the agent is OpenCode's own client. Shepherdr
  never gives a session an id of its own: OpenCode's free models refuse one.
- **Models shown.** `opencode.models` (Settings → OpenCode, Everywhere or this machine) limits the models the menus offer to
  glob patterns on `provider/model` or on the model alone, comma or space separated, any case: `shepherdr set opencode.models '*-free'`.
  `all` (the default, or empty) offers every model OpenCode lists, and `none` offers no model at all (OpenCode itself leaves
  the pickers: [Available models](#available-models)). The others stay usable by id. A model left out of the menus
  still shows in Models → Summary and Limits where it has a cap of its own, is a slot's model, runs now or had usage this week, behind its CLI's
  closed line, or as a marked row where something runs on it. Every other CLI has the same list: see [Available models](#available-models).

## Antigravity

Antigravity (`agy`, read against version 1.5.8) is a chat CLI like the others: Settings and Restart offer
it, and its replies show in the chat. Shepherdr starts it in the agent's herdr pane and reads its conversation store read only.

- **Models and efforts.** `agy models` lists each model with its effort in the id (`gemini-3.8-flash-low`, `claude-opus-5-5-high`).
  The menus show each base model once (`Gemini 3.8 Flash`) with the efforts its ids have, lowest first; a model with no
  effort in its id has none. The run takes the full id (`--model gemini-3.8-flash-high`) and never `--effort`, which conflicts
  with it. A model with no effort set takes its medium variant, else its lowest. Its usage counts under `agy/<base model>`
  (the same model at any effort is one row). A session with no model says "Antigravity default" in the summary.
- **How it starts.** `agy` in the agent's folder with its model, and `--dangerously-skip-permissions` unless the role's access
  is ask (then agy asks itself). The folder is trusted for that session only, through `--settings` (never written to agy's
  own settings): a new worktree is a folder agy has not seen, and it would otherwise stop on agy's trust screen. The role's instructions travel as the agent's first hidden message. A resumed agent goes
  back with `--conversation <id>`: never `--continue`, which takes the newest conversation of the whole machine.
- **The chat.** Each conversation is a database of its own under agy's store (`~/.gemini/antigravity-cli`, read only: nothing is
  written there). Shepherdr finds the newest conversation of the folder in its summaries and copies the final steps into
  `<shepherdr home>/agy/<conversation id>.jsonl`, which the chat reads: the human's and the agent's words, each tool call
  (a shell command with its output), the model and the tokens of each reply, and the errors. A step still running is read
  once it is over. A tool call that failed (a file that is not there, a bad line range, a refused command) is a failed step
  with its error words one tap deeper, never an error: the model reads it and goes on. A provider's error step (its quota, a
  rate limit) is read as a cut-off with its HTTP status, so the retries, the waits and the backup agent apply as for the
  other CLIs; agy retries a failed request by itself (up to about 22 s between tries), so an error that young is not a
  cut-off yet: it is looked at again once it has stood 30 s with nothing after it.
- **Background commands.** agy runs long shell commands in the background and its turn can end while they run. Their
  count in the footer ("· 2 task(s)") or their rows below the input box count as work while they run, as Claude Code's
  shells do; once they are gone the task needs you again. Its approval prompts are not read from the log: they show on
  the pane's screen.
- **Headless runs.** The probe and the advisor run `agy -p <prompt> --model <id> --output-format json --mode plan`, the probe
  in `<shepherdr home>/agy/headless/`, the advisor in the folder of its work. The answer is JSON (`status`, `response`,
  `error`): SUCCESS with exit 0 is an answer, anything else is a failed run and its error is said. Their conversations are
  listed in `<shepherdr home>/agy/headless.json` (the last 200), so the chat never takes one for an agent's.
- **Errors.** An error step's words go through the same word lists as the other CLIs: an invalid model ("invalid model
  selection", "is not recognized as a known model") is a model it does not have, which is not waited out.

## Models

Settings → How Shepherdr runs → **Models** (after Agents) is the one place where the operator manages model switching and
limits. It is a page of eight tabs, a real tablist (the arrow keys, Home and End move along it; on a phone each tab keeps its
name on one line and the row scrolls sideways inside itself, the tab shown brought into view, a count in the tab's corner):
**Routing**, **Priority**, **Available models**, **Limits & usage**, **Queue**, **Summary**, **Ranking** and **Policy**. The tab shown is kept
with the page, so a reload the app makes itself and a step back in the browser land on it; each tab's code is brought in when it
is opened (Routing comes with the page). **Limits** is no page of its own any more: it is a name for the Limits & usage tab, and
anything that opens "Limits" (a link, a plugin's `openPage('Limits', level)`, an old note) lands there. What waits now was part of
that tab and is the Queue tab: `Queue` and `Waiting` name it the same way (`openPage('Queue', level)`). **Models by priority**
and **Ranking** were pages of their own, right after Models in the list: they are the Priority and Ranking tabs now, and
`openPage('Models by priority', level)` and `openPage('Ranking', level)` land on them.

- **Routing** (the default, this section): the profiles bar, **Replace a model…**, the chain table, and **When the primary
  is back** at each level.
- **Priority**: the models a `high` or `critical` task and its reviewer run on, at every level, [below](#models-by-priority).
- **Available models**: which models each CLI offers, [below](#available-models).
- **Limits & usage**: every limit of this machine with what each provider has used, [below](#limits) and
  [Quotas](#quotas).
- **Queue**: every task that waits to start or to go on, and why, [below](#queue); its tab carries the number of tasks held for
  room, and no number when none is.
- **Summary**: where the work runs and the warnings, [below](#summary); its tab carries the number of warnings it shows.
- **Ranking**: how the models that ran finished tasks rank, weighed the way a preset says: what the tasks delivered (merged or
  closed), the reviews and your ratings (`shepherdr task rate`), the merge gate, the models' reliability and what they used.
  The period (1d, the last 24 hours from now, then 7d, 30d, 90d or All), a space, a role (Tasks or Reviewers), a preset
  (Balanced, Quality, Reliability, Efficiency or your own Custom weights, saved with **Save weights**) and the three toggles
  **Clean runs only**, **By effort** and **Active only** sit above the table. **Active only** keeps the models Settings uses
  now for the role: a primary or a backup of its chain or of a priority level's chain (`task.high`, `reviewer.critical`), at
  Everywhere, this machine or any space, and not blocked by a cap of 0 at this machine or Everywhere (a model that cannot
  run is not active); a space's own chain counts whatever space the filter shows. When it leaves nothing, the table says
  that Active only did. A row with few tasks in a short window (1d) stays, marked **low**, with no rank. A header sorts the
  table and the same header again turns the order; hovering or focusing a header (a tap on a fact's name, or on the (i)
  beside a card's place, model, score or signal) opens a panel on what the column measures, where its number comes from and
  what is good, and the score's panel names the weights of the preset in use; the words live in `shared/ranking-help.ts`,
  beside the marks and formulas they explain (`shared/ranking-marks.ts`). A row's **Details** open its parts, rounds,
  spaces and newest tasks, and **Edit in Routing** shows the Routing tab. A phone gets one card per model. Summary's
  **View ranking** opens it, and `shepherdr models rank` prints the same rows.

**Routing** shows every level's agent settings in one table, so a space's
models can be seen and changed next to the others. Rows: **Everywhere**, this machine, and each of its spaces (the home
space only when it sets one of these keys itself: its settings are then in Settings → Agents, and it gets its row here).
Columns: **Tasks**, **Coordinators**, **Reviewer** and **Advisor**, one cell each holding the role's **whole chain**, then
**Max tasks** (`space.maxTasks`) and **Merge train** (`merge.train`). The columns have fixed widths and a chain's lines wrap
inside its cell, so ten backups in all four roles never make the table scroll sideways (a phone's cards neither).

- **A chain cell** lists the entries that are on, the Primary first and each backup after it, one to a line:
  `pi · opencode-go/deepseek-v4.1-flash · high`, `Codex`. What the row sets is strong and what it inherits is faint, part by
  part (a row that sets only the model of an entry shows just that model strong), and where the rest comes from is said once
  under the chain: `from Everywhere`, `rest from vm-str and defaults`, `defaults`. An entry that cannot start is marked on
  its line: **not available** (its CLI's list of [available models](#available-models) leaves it out, or the CLI's list is
  `none`, so an entry on it is marked even with no model set), **blocked** (0 allowed
  in the caps) or **out until …** (its provider has run out). A chain that is exactly what the level above gives, set in
  this row, says **Same as vm-str** (or Everywhere) with a **Reset**.
- **Spaces that set nothing fold** into one line under the rows (`2 spaces follow vm-str and Everywhere: a, b`), which opens
  them as rows of their own, each still editable. A space leaves the fold once it sets something; a reset that leaves it with
  nothing keeps its row in view until its editor is closed. This machine's own row never folds.
- **The chain editor** opens from a cell (a popover on a desktop, under the line on a phone): one entry to a line,
  **Primary**, **Backup 1** … **Backup 10**, each with its **Agent**, **Model**, **Effort** and **Max at once**, which are
  the controls Settings has (a CLI's own models and efforts, as its list offers them). **Max at once** shows the model's
  cap from [Most agents at once](#models) (`models.maxAtOnce`), read at this row's level like the marks: its number where
  an entry of its own or a broader CLI/provider entry holds it (the words say which and where, `2 · pi · spark`), pressed
  opens the same editor Limits & usage has — No cap / Blocked · 0 allowed / Limit, with the level it is set at, a space
  row's opening at that space — and its save writes the same setting in the same place. A model held at 0 says **blocked ·
  0 allowed** and where the 0 is set; its one way out stays this step's **Unblock**. An entry with no model picked, or on a
  CLI that offers no model, has no cap control. A change writes the same keys Settings writes
  (`task.agent`, `task.model`, `task.effort`, `task.fallback2…`, …) at **that row's level**, so a change in a space's row is
  that space's own. A CLI change also resets a model or effort the new CLI lacks, to default, so it is never refused for
  what the screen moved itself. A change of a task or reviewer key asks **Apply to the tasks already created?** when a waiting
  task would change, as Settings does; the question is drawn above the editor.
- **Reorder, insert, remove.** Drag an entry by its handle (the lines at its left) with a mouse, or hold the handle with a
  finger and slide it. Its ⋯ menu also offers **Move up**, **Move down**, **Insert above**, **Remove** and **Set for every
  space…**. A move carries the whole entry (CLI, model and effort); moving one to the top makes it the Primary. Insert above
  starts the new entry on the CLI of the entry whose menu was opened. **Remove** takes the entry out and compacts the chain:
  the later ones move up, so no off entry is left between them; the Primary of a chain is not removed (change its agent), but
  the advisor's may be. **Add a backup**, under the entries, starts the next one on the CLI of the one before it. The chain is
  read as that row sees it and written at **that row's level in one change** (inherited entries become that scope's own), and
  Everywhere, this machine and the other spaces are untouched. A chain with all six positions on cannot take another entry.
  `shepherdr set` still changes one key at a time; the web app's `model-chain` action (move, insert, remove, reset) is the atomic one.
- **Reset to inherited** (in the editor) removes every key of the whole chain the row sets, in one change, so the row reads
  the levels above again.
- **Make this the default…** (in the editor, for a space or this machine): the chain this level reads is written at
  Everywhere, and the levels you choose run it, all in one write. The dialog lists **every level** (this machine, each
  space, the one you opened it from too), each with a checkbox, **all checked**, and **Select all** / **Select none**. A
  line per level says what happens. Checked, a level reads the default: one that sets a chain of its own loses it (`Runs
  now: Codex · GPT-6-Sol · high → Codex. Its own chain is removed. Will read Everywhere's chain.`), and one that only
  follows has nothing to remove (`Sets no chain of its own. Will read Everywhere's chain.`). **Unchecked, a level keeps the
  chain it runs now**: its own stays (`Keeps its own: …`), and for a level that only follows, or sets only some keys, the
  chain it runs now is written as its own in the same write (`Keeps what it runs now, written as its own chain: …`), so the
  new default changes nothing for it. The button says what it does (`Make it the default for 7 levels`). So a chain changed
  in one space goes to the spaces you leave checked and to no other.
  A level that is kept can sit between Everywhere and the others: when this machine keeps its own chain, the spaces that
  were reset read the machine's, not the default, and the dialog says so in the warning colour (`gtm, herdr-projects will read
  vm-str's chain, not the new default, because vm-str keeps its own.`); and when no level would read Everywhere's chain at all
  (every level keeps its own, or the machine shadows the rest), it says that plainly instead of leaving it to be found.
  The preview is the server's plan for the boxes as they are (the `chain-default` action takes the checked levels that set a
  chain as `reset`, their ids or `all`, and the unchecked ones as `keep`; with no `reset`, as before, only the levels whose
  own chain is the very one they would read anyway are reset), and Apply
  writes that same plan from the ids it is given, in one write; the waiting-tasks question follows, for Everywhere and for
  each level that was reset. A chain Everywhere has already, with no level checked, is refused with the reason.
- **Replace a model…** (above the table): pick a model that slots set themselves (`Codex · GPT-6-Sol · 3 slots`) and what
  takes its place (agent, model, and effort: each slot's own where the new model takes it, or one level for all). The preview
  lists every slot that changes, as `level · role · position: was → becomes`, and one write changes them all, each at its own
  level (a slot that sets neither its agent nor its model is left to the level that does). The question about the waiting tasks follows.
  Each CLI offers its own models and efforts here, as everywhere else.
- **Set for every space…** (an entry's ⋯): one slot's CLI, model and effort for every space. Either **each space's own**
  (written at each space, replacing its value), or **Everywhere, and reset the spaces** (Everywhere gets the value, and
  this machine and each space lose their own, so every space reads Everywhere's). It closes once written, and the
  waiting-tasks question comes after it, once for all the spaces it reaches.
- **Max tasks and Merge train** cells open a small popover with their one control, as before.
- **Copy this space's models to…** (a space's ⋯): every slot of the four roles, with its backups, written at the level
  of each chosen space, where the space doesn't already set the same value. Max tasks and Merge train are not copied.
- **When the primary is back** (`backup.watchReturn`, under the table): one line per level with its value (go back, tell me or
  off), strong with **Set here** and a Reset where the level sets it, faint with **From Everywhere** (or this machine, or
  default) where it follows. It applies to every backup of every chain above; [what it does](#when-the-primary-is-back).
- **Agents and How tasks work use the same editor.** Each role's backups there are this chain, as one cell under the role's own
  Agent, Model and Effort rows, at the level the page edits (a space's, this machine's or Everywhere's): the same list, the
  same editor, with Remove. Only another machine's levels keep the page's own Backup rows, since its table is on that machine.
- A warning's **Change…** in the Summary opens the chain of the row it names in the Routing tab (unfolding the row if it was
  folded), with the entry it names marked.
- Everything here is the same settings as in Agents, How tasks work and Space: nothing new is stored, and a value a
  table writes is the value Settings shows for that level. The table reads every level at once (`models-matrix`, a
  read action; the summary phase reads the same table).
- Only this machine's levels are shown. Another machine's models are on that machine's Settings page.
- The caps and limits of every space, provider and model (Max tasks, the sub-limits) are on the Limits & usage tab, next to
  this one: see [Limits](#limits); what waits and why is on the [Queue](#queue) tab.

### Available models

Each CLI lists every model it has, so the pickers, the Summary and Limits would offer them all. A machine says which
models are **available** with one list per CLI: `claude.models`, `codex.models`, `pi.models`, `opencode.models` and
`agy.models` (Settings → Available models, Everywhere or this machine; this machine's own value wins). Each is the
format `opencode.models` has always had: glob patterns on `provider/model` or on the model alone, comma or space
separated, any case (`claude-opus-*, claude-sonnet-*`, `gpt-6*`, `spark/*`, `gemini-3.8-*`, `*-free`); `all` (the
default, or empty) is every model the CLI lists, and `none` (the word alone, any case) is no model at all. The patterns are
matched in the order written, and that order is the order of the menus. Claude Code's extra accounts (`accounts.json`
aliases) follow `claude.models`. `all` and `none` are written on their own: `none, gpt-6*` and `all none` are refused
(`Write none on its own, or the patterns without it.`), as `all, gpt-6*` always was.

- **`none`: a CLI that offers no model.** `shepherdr set codex.models none` (or **None** on the Available models tab)
  takes the whole CLI out of this machine: every model of its catalog, every name outside it (an older model, a model
  outside pi's `enabledModels`, a stale name a cap still holds) and the CLI's own default (a chain entry that names the CLI
  with no model, the key `codex/unknown`) are unavailable. No new agent starts on it: a chain entry on it is skipped like
  a model left out of a list, for the next entry of its chain, and one that is a task's only choice is held as `Blocked:
  every model it may use is on a CLI that offers no model`, never waited for (a start by hand is refused with `codex offers
  no model (its available models list is none): change its agent or the available models in Settings → Models.`). A run
  already going on the CLI continues, as for a model left out. The pickers do not offer the CLI for a new choice (the Agent
  and Backup rows, the chain editor and **Add a backup**, **Replace a model…**, the restart sheet); a slot, or an agent,
  that already names it keeps its words, marked **not available** in the Routing table. Limits & usage, the Summary and the
  + column draw none of it: no provider and no model is a row, and what a cap, a slot or usage still says of it is behind
  that CLI's one closed line (`N models not on the available list · Show`), its own cap one entry of it; something running
  or held on it stays a row, marked, and so does the CLI's own default row (`Codex default`) while an agent runs on it.
  Writing `none` is allowed while chains still use the CLI: it says so where it is set and in the Summary, which warns
  about each slot on it (`Tasks · Primary in home is on Codex, which offers no model: …`) and, for a role whose every
  entry is unavailable, that it can never start. An empty text (a settings file from before `none`) is still every model.
  `none` on `claude.models` also takes the extra accounts out, which follow it.

- **What a list changes.** The pickers (Settings' Model rows, a backup's, the + menu, the restart sheet), the Models
  table's choices, Models → Summary and Limits (a provider lists only the models its CLI offers) and the Limits + column
  offer only the available models. A model left out is **not removed**: it is still found by id (`shepherdr task add
  --model`, a value already written in Settings) and keeps showing where it has a cap, is a slot's model, runs now or had
  usage this week: behind its CLI's closed line (`3 models not on the available list · Show`) on Limits & usage and the
  Summary, and as a marked row where something runs or waits on it ([Limits](#limits)). A stored value is never dropped, and a model a slot already names stays in
  that slot's picker. A pin or a recent pick of a model the list leaves out does not bring it back into a picker.
- **Nothing new starts on a model a list leaves out.** Wherever Shepherdr chooses an agent (a task's first start, a takeover
  after a cut-off, a restart or a switch by hand, a relaunch of an agent that stopped, the way back to a primary, a
  coordinator's start or takeover, a review round, an advisor's answer) such a model is blocked the way a model at 0 in
  `models.maxAtOnce` is: it is skipped in a chain for the next model with room, and one that is a task's only choice is held
  as `Blocked: every model it may use is not on the available models list` (its card says the same, and what to change),
  never waited for. It starts once the list takes the model in or its agent changes: a change of a list looks at the held
  tasks again at once. An agent already running on it is never stopped. A start by hand is refused with the same words
  (`Not restarted: … is not on the available models list: change its agent or the available models in Settings → Models.`).
  It holds only for what a list leaves out: a CLI's own older models and pi's models outside its `enabledModels` are not
  blocked by it, and with the list at `all` (the default) nothing changes. A model that is also at 0 says its 0. Models →
  Summary warns about every slot of a role (primary or backup) that names such a model, about a role every model of which
  is blocked or off its list, and about agents still running on one; the restart sheet marks the model **Not available**,
  and the Queue groups the tasks it holds under `Every model not on the available list`.
- **pi** has its own list outside Shepherdr, `enabledModels` in pi's settings. `pi.models` applies on top of it: a model is
  offered only when both let it through. A model outside pi's `enabledModels` stays where it was (usable by id), and
  pi's list stays the outer source.
- **pi's OpenRouter list** (`pi.openrouterList`, Settings → Available models, Everywhere or this machine, `off` by default).
  pi's own copy of OpenRouter's catalog lags: a free model released the day before was missing from it. pi still runs such a
  model by id, but Shepherdr would not, since a model its CLI's list does not hold becomes the CLI's own default. With `on`,
  pi's list also takes the list OpenRouter publishes at `https://openrouter.ai/api/v1/models`, read each time pi's list is
  read and asked again at once when the setting changes. The request is public: no key, no cookie, and nothing of this
  machine or its user in it (only the `accept` and `user-agent` headers). Only text models that take tools are kept; routers
  (`auto`, `free`…) and aliases (`~provider/…`) are left out, and so is a model with a negative published price: OpenRouter
  writes -1 for a price that varies with the model a router picks. Each is named `openrouter/<id>` with its price per million
  tokens, and a model priced at 0 is free whatever its id says, so `:free` is not needed. With `on`, OpenRouter's published
  price is the one used for its models, in place of pi's own catalog's. A model of pi's own list that the published list does
  not hold as a text model taking tools is marked as taking none and has no price, so the policy never offers it (pi still runs
  it by id). OpenRouter's routers and aliases have no price of their own (a router picks whatever model it runs,
  which may be paid), so Shepherdr gives them none, with the setting on or off, though pi's own catalog says 0 for them. When
  the request fails or holds no model, the list saved last is used while it is under 24 hours old (`openrouter-models.json` in
  Shepherdr's home), and none after that. A model it adds starts by its id (pi says it uses a custom model id). Where pi's
  `enabledModels` is set and does not name it, the model is kept in `others`: usable by id, not in the menus. Without
  `enabledModels`, pi's whole list is in the menus, these models too. OpenCode's list, and pi's Command Code models, need none of
  this: each comes from its provider's own list.
- **The CLI's own older models** (the ones Claude Code and Codex keep outside their menus, offered once one is in use)
  are not part of the list: it picks among the models the CLI offers, and the older ones behave as before. Codex's
  built-in fallback table (used until `codex debug models` answers) is scoped too.
- **A list that matches nothing** keeps every model on offer, never an empty picker, and Models → Summary warns about it
  (`claude.models (…) matches none of Claude Code's models, so every one is on offer`). A value that is no pattern is
  refused when set, and ignored (logged once, every model listed) when a file holds it.
- `shepherdr models` names the models a list leaves out apart from the CLI's older ones. The lists are not part of a
  [profile](#profiles).

**On the Available models tab** (the tab is the whole body: no fold around it), **Available models** shows each CLI as one closed line
(`Claude Code · 3 of 4 available`, `pi · all 11 available`). A line opens to the CLI's whole list, offered and left out: a
search box (a model's name or its id), **All** and **None**, and a checkbox per model, grouped by provider where ids carry
one (pi's and OpenCode's), each group with its own count, All and None. With a search typed, All and None act on the
models it shows. A model that a slot, a cap or a running agent still names says where ("In use: Tasks · Primary
(lyvora-app) · cap 3 (this machine)"); unchecking it is allowed, and the mark then reads "Still in use, left out". A change
is written at once as the CLI's `<cli>.models` at **this machine**, through the same setting action Settings uses: the
checked models as a list (their ids, in the CLI's own order), `all` when every one is checked, and `none` when nothing is
(**None** with no search, **None shown** or a provider's **None** that leave nothing checked, unticking the last ticked
model). The line then reads `none of 7 available`, and the open CLI says plainly that it offers no model, its own default
included, that no new agent starts on it and that a run on it goes on, and what still names it: its slots by role, entry and
space (`Tasks · Primary (home, app)`, an entry on its own default too) and the agents running on it, or `Nothing names it
now.` Ticking a model writes that list again. A CLI that has listed no models (not installed here, say) has nothing to tick:
a button, **Offer no Antigravity model**, writes `none`, and **Offer every Antigravity model again** writes `all`. A CLI whose patterns keep no
model says so on its line, and **Write patterns** opens the Settings page where its patterns are text (OpenCode's own page,
or Available models).

- **Move blocked models here…** shows while some model has a 0 in **Most at once per model or provider**
  (`models.maxAtOnce`) at this machine or Everywhere: the allowlist that was built by hand out of zero caps. A preview
  comes first, with the counts per CLI (`OpenCode: 37 models become unavailable`), the entries that name a model no CLI
  lists any more, and the entries that go in all. **Move** then leaves those models out of their CLI's list (written at
  this machine, in one write with the cap texts) and takes their 0 out of the level it is at (a level left with no
  entry goes back to what the level above gives, as the cap editors do: when that is this machine's own caps, the preview
  says that Everywhere's caps apply here from then on, and names them). A 0 on a model no CLI lists any more goes too.
  A CLI that is blocked whole is written as its list set to `none` (the preview says `Codex offers no model from then on`
  and lists its models and entries): a 0 of its own (`codex=0`, `claude=0`, `agy=0`: the entry of a CLI that is one
  provider) or a 0 on every one of its models. Before `none` existed neither could be written as a list, so the first was
  left alone and the second skipped ("every model is at 0, so its list is left as it is"). Where Claude Code has extra
  accounts, which follow its list, none would block them too: Claude Code is left as it is and the preview says why.
  It leaves alone every other provider's own entry (one provider of pi or OpenCode, an account's), every cap above 0,
  every space's own entries, an account's models, a model of a CLI whose list is not read yet, and a CLI's older models.
  Nothing moves by itself: it runs only when you press Move, never on load or on an update, and running agents keep
  running.
- The read actions are `models-available` (each CLI's models with which are available and where each is named) and
  `models-move-blocked` (`apply: true` moves; without it, the preview).

Shepherdr reads each CLI's model list every ten minutes on the main machine (the first read half a minute after start), and
remembers per model when it was first and last seen, whether it is gone, and whether it is free: by its price where the CLI's
list says one (OpenCode's and pi's do), by a `-free` or `:free` name otherwise (Claude Code's, Codex's and Antigravity's lists
name no price, so only the name counts there). The record is kept in `model-catalog.json` in Shepherdr's home. A CLI's first
read is its baseline, so its models are not news. `shepherdr models catalog` prints it: `--free`, `--new DAYS` (the last DAYS
days, after the baseline), `--gone`, `--tier free|local|mid|top` (each model's tier: see Model tiers above),
`--refresh` to read the lists first, `--json` for the whole record; its `Test` column is the result of each model's last test (see
Model tests below). A new free model, or one that
turned free, is said in a card in the home chat; a model that left its CLI's list or stopped being free while a chain still names it
is said in a card and an alert. New proposals of the [model policy](#model-policy) are said in a card of their own.

### Model policy

The model policy proposes changes to the tasks' chain, the models a task starts on and falls back to (see [A chain of
backups](#a-chain-of-backups)). Its switch is `models.policy`: `off` (the default) proposes nothing, and `suggest` plans the
changes and shows them as proposals. In suggest mode nothing is applied by itself: the human applies a proposal, dismisses it,
or undoes an applied one, in Settings → Models → Policy or with `shepherdr models plan`. An agent cannot, and no refresh or
restart does. It is set Everywhere (`shepherdr set models.policy suggest`) or at this machine (with `--machine`), and only by
the human: a coordinator's chat and a task's agent cannot set the three keys.

**What it reads.** This machine's tasks' chain, as this machine reads it, and for each model it knows:

- the model catalog (above): whether its CLI still lists it, when it was first seen, whether it is free, and its tier from
  `models.tiers`;
- whether it takes tools, where its list says so (pi's OpenRouter models, with `pi.openrouterList` on): a model marked as taking
  none is never admitted and is in no group, so an applied group takes it out of the chain;
- its last test result, when it has one (see Model tests below);
- its cap in `models.maxAtOnce`, and its CLI's list (`<cli>.models`);
- the evidence of the tasks finished in the last 14 days. A task is credited to the model that did most of its work, not to the
  model it started on: a task that started on a full primary and was finished by its backup counts for the backup. A takeover
  counts against the model it was taken off for a fault of its own; a sign-out counts against no model. Every rate
  comes with its 95 % interval, so a rate on a few tasks says how little it knows.

**Model tests.** The policy gives every free model a chance, and a test decides which ones are offered. No rule about the provider a
model comes from decides: a free model is offered when it passed its test, or when it has finished tasks here. The free models the
policy considers are the ones `models.policy.admit` names, by default the free ones of OpenCode, Command Code and OpenRouter. A test
is one run of a model's own CLI on a basic programming exercise: the model implements a small `slugify` from a written specification
of six rules, as an agent, with the file tools only (no shell, no web, no session, no MCP servers, none of the person's settings). The
check runs the model's file in a sandbox with no network and a time limit, against thirteen cases; the model's code never runs outside
that sandbox, and without bubblewrap no model is asked.

The four results, and what each means for the queue:

- **pass** (all thirteen cases): the model is offered, and its own tasks judge it from there. It is never tested again by itself.
- **fail** (the code gives a wrong answer, or no answer at all): not offered, and it is tested again after seven days, or at once when
  the exercise has changed since.
- **no-answer** (a limit, a timeout, or a provider's error that is not a missing model): not a failed test. It is tested again after an
  hour.
- **unavailable** (the provider says the model is not there): tested again after a day.

A free model that has never been tested, or that waits for its next test, is named in the plan's notes as waiting for its test; one
that failed is named as failed. Nothing is tested by itself when the human blocked it (a cap of 0 in `models.maxAtOnce`), when it is a
router (OpenRouter's list leaves routers out), when its provider says it takes no tools, or when it already finished tasks here: its
own tasks judge it. Claude Code's,
Antigravity's and the local models are never tested either: the default admit patterns do not name them, since they are the
operator's own choices, placed by hand or by tier. A pattern added to `models.policy.admit` is what widens the set.

`models.policy.test` (`off` by default, Everywhere or at this machine, only by the human) says whether the server runs the queue by
itself. It runs only while `models.policy` is `suggest`: after each ten-minute read of the catalog (once the read is over, never inside
it), it takes the free models in the queue that are due, in the queue's order, at most two a read and one at a time. A model whose provider
is at its cap in `models.maxAtOnce` is skipped and stays due (a provider with no entry always has room; a blocked one never does). A run
that ends with a limit (`Out of allowance`, `Out of credit`, `Rate limited`) stops that provider for the rest of the read. A pass tells
the policy's card at once, when it makes a proposal possible. Nothing runs on a worker machine.

**The command.** `shepherdr models test` prints the queue's state in words: whether it runs by itself (`on` or `off`), the counts of
waiting, passed and failed models, the model under test now, and one line a model: its state, the day and the seconds of its test, and
why. `--json` prints the view. `shepherdr models test <model>` runs that model's test now, whatever `models.policy.test` says, and prints
its result in one line. It is the human's alone: a chat is refused. It is refused for a model the catalog does not hold, for a model that
no pattern of `models.policy.admit` names (a Claude Code, an Antigravity or a local model, whatever the policy's mode), and while another
test runs. It ignores whether a model is due, the two a read and the provider's room; it shares the one-at-a-time guard with the queue.

**The actions.** `model-tests` answers the view. `model-test-run` takes a model's `key` and answers the record it kept, or why it did not
run. The demo never tests a model: its two seeded results answer `model-tests`, and `model-test-run` is refused.

**The Test column.** `shepherdr models catalog` shows each model's last result after its tier: `pass`, `fail`, `unavailable`, `no answer`,
or nothing when it was never tested.

The results are kept by model key in `model-tests.json` in Shepherdr's home: the result, its reason, its time, the exercise it ran on, and
how many tests the model has had. A record of a model untouched for 90 days is dropped on the next write.

**The proposals.** There are seven kinds, with the thresholds the planner has (`POLICY_RULES` in `server/live/model-policy.ts`):

- **Retire**: a model its CLI no longer lists is taken out of the chain, unless it is the only model the chain runs.
- **Reserve**: a top-tier model is taken out of the chain and kept for review and coordination, so the tasks do not spend it on
  work a cheaper model does. Not when it is the only model the chain runs.
- **Demote**: a model taken off for a fault of its own in at least 15 % of its tasks, at 95 % confidence (the lower end of the
  interval is 15 % or more), over 8 tasks or more, moves to the end of the chain, where a task reaches it last.
- **Lower**: a model with a cap of its own of 2 or more, taken off for a fault of its own in at least 10 % of its tasks, at 95 %
  confidence (the lower end of the interval is 10 % or more), over 8 tasks or more, has its cap halved, down to 1 and never below.
  Fewer run at once, so fewer tasks are cut off while it fails. Not for a model that is retired or reserved.
- **Raise**: a model with a cap of its own of 1 or more, not blocked and not a local one, at its cap in at least 30 % of its looks
  of the last 7 days (see below) over 30 looks, and taken off for a fault of its own in at most 20 % of its tasks, at 95 %
  confidence (the upper end of the interval is 20 % or less), over 8 tasks or more, has its cap doubled. The cap stops at 8 (the
  most a raise takes it to) and at its provider's total in `models.maxAtOnce` (`provider=N`), which a model's own number may never
  pass; no proposal when that is not above its cap. A local model's cap is its machine's limit, so it is never raised. Not for a
  model that is retired, reserved, demoted or lowered.
- **Admit**: a free model the CLI lists, that the chain does not run yet and that passed its test or has finished tasks here is tried
  after the last free position of the chain, or after the first position when no free one is on, so an untried model is never the
  primary. It gets a cap of 1 when it has none. Only the free models `models.policy.admit` names are offered, at most ten at once,
  and only where the chain has an off position to take them. A model with a cap of 0 is never offered. The default names the free
  models of OpenCode, Command Code and OpenRouter (`opencode.opencode/*, opencode.opencode-go/*, pi.commandcode/*, pi.openrouter/*`):
  Claude Code, Antigravity and the local models are not in it; `off` offers none. A passed model's why says `It passed its test.`.
- **Reorder**: the positions of the tiers in `models.policy.order` (`free, local, mid` by default) are filled in that order; a
  position of a tier the order leaves out keeps its place.

**Chains by group.** Beside the proposals, the plan offers two whole chains, each applied in one go and undone like a proposal.
**Only frees** holds the free models only: the ones the CLIs list now that are not blocked, do not keep failing, and are qualified
(they passed their test or have finished tasks here), the proven ones first (a model with at least 5 finished tasks of its own here, or the same model's), then the fewer review rounds, the higher
merge rate and the more tasks. The unproven ones come after them: first those a position of the chain runs now, in the chain's order
(the operator's own pick keeps its place), then the others newest first. The admit proposals take their free models in the same
order, minus that first step (a candidate is never in the chain): the first ten are offered, and the plan's note names the rest.
It fills the positions and leaves the rest off. It has no last resort: when every free model is out of allowance the tasks
wait, and the group says so. **Balanced** reserves a position for each local and mid-tier model that is enabled (the chain runs it, or its cap in `models.maxAtOnce` is above 0) and not failing; the free
models fill the positions left, and the chain is then sorted by `models.policy.order`. A model that is failing (its tasks were taken
off for a fault of its own, at the demote rule's bound), unlisted, blocked or marked as taking no tools is in neither group. Balanced
names an untiered model it leaves out: give it a tier in `models.tiers` to place it. A top-tier model is in no group. An unproven model with no cap of its
own gets the trial cap of 1 in a group, as in a proposal; a local or mid-tier model never gets a cap from a group, since its room is
the operator's to set. A group that is the chain now is said so, and there is nothing to apply.
A group is not dismissed, and the chat is not told of it as news: it is on the screen and in `shepherdr models plan`. Apply one with
`shepherdr models plan apply group:only-free` or `shepherdr models plan apply group:balanced`; the action is still
`model-policy-apply`, with the group's id.

**How often a model is at its cap.** Each catalog read (every ten minutes on the main machine) looks once at every model with a cap
of its own above 0 in `models.maxAtOnce`, in suggest mode only. A look is counted, and counted as at the cap when the runs of that
model (the ones the caps count) reach its cap. The looks are kept by day in `model-policy.json` for 14 days, and the planner reads
the last 7 days of them: a raise needs a model at its cap often enough, not once.

**What applying writes.** A proposal is one write of the settings, all of it or none: the chain, at this machine when this machine
sets any key of the tasks' chain and Everywhere otherwise; the cap an admit gives its model; and the model added to its CLI's list
when the list leaves it out (a list that says `none` is replaced by the model, any other list gets it appended, and an empty or
`all` list is left alone). A raise or a lower writes only its model's cap, and the chain stays as it is. Applying keeps the values
it replaced, so **Undo** puts each one back where it still reads as the apply left it. An undo is refused, and says so, once a value it wrote has changed by hand: that change is then made by hand. The last 50
applied proposals are kept. **Dismiss** hides a proposal for 30 days.

**What it does not reach.** The reviewer's, coordinator's and advisor's chains, and the chains of a priority ([Models by
priority](#models-by-priority)), are not planned or written. A space that sets its own tasks' chain keeps it, and the plan names
those spaces. A worker keeps no policy: the policy runs on the main machine.

**New proposals.** Each catalog read (every ten minutes on the main machine) tells the home chat of the proposals it has not told
of yet, in one card: `Model policy: 1 new proposal: <title>. Settings → Models → Policy, or shepherdr models plan.`, or with more,
up to three titles and how many more. No alert is raised. A proposal is said once while it stays in the plan; one that has left
the plan is forgotten after 30 days, so it is said again if it comes back. A dismissed proposal is never said.

**The command.** `shepherdr models plan` prints the plan: the chain now, each proposal with its reasons, the chain after it and
what it writes, the notes, how many are dismissed, and the last five applied ones with their undo. `--json` prints the view.
`shepherdr models plan apply <id>`, `dismiss <id>` and `undo <id>` make the three writes and answer in one line. A chat, an
agent's or a coordinator's, can read the plan, but its writes are refused: the human applies, dismisses and undoes.

**Where it is kept.** `model-policy.json` in Shepherdr's home: the dismissed proposals, the applied ones with the values each write
replaced, the proposals the chat was told of, and the looks at the caps. The screen and the command use four actions: `model-policy` answers the view;
`model-policy-apply`, `model-policy-dismiss` and `model-policy-undo` take a proposal's `id`, and each answers whether it held, why
not, and the view after it.

### Summary

The **Summary** tab shows where the work runs, per provider and per model, and what the providers have been doing; its tab
carries the number of warnings it shows (a hidden warning is not counted). Its table reads Provider, Quota, Run-outs, Used, Configured and now, left to right, and fits
a 1280 to 1440 px window without sideways scroll (the Provider column stays in view if it must scroll). It is read from the same settings as the table, plus what runs and waits now and the usage
of this machine's agents (`usage.json` in Shepherdr's home, read from the agents' logs, never from another session folder).

- **Per provider**: a row with its share of the tokens in the last 24 h and 7 d (a thin bar each), its **models** under it
  (`models-summary`, a read action). The rows are grouped by harness, under a heading, in this order: Claude Code, Codex, pi,
  OpenCode, Antigravity. A single-account CLI is one row named after it (`claude`, `codex`, `agy`; see [Antigravity](#antigravity)).
  pi and OpenCode have a heading each, with a row per provider: pi's `commandcode`, `opencode-go`, `spark`… (pi's model ids carry
  it), and OpenCode's `opencode` (Zen, free models), `opencode-go`, `nvidia` and its local servers (see [OpenCode](#opencode)).
  A local server (spark, radeon, avell, dell, lmstudio, ollama) has no quota: it is marked local.
  Each provider is named as the table names it (`spark` is "Spark (local)", `anthropic` "Anthropic API", `nvidia` "NVIDIA API",
  `amd-tokenlab` "AMD TokenLab"; an id with no name of its own is title-cased, see [OpenCode](#opencode)). A provider named
  outside its group reads "<harness> · <provider>": "pi · Spark (local)", "OpenCode · OpenCode Go"; a single-account CLI
  alone, as "Claude Code".
- **Every provider a CLI offers.** The table lists each provider that any CLI offers on this machine, read from each CLI's
  own list: pi's models (the ones its `enabledModels` names, see below), OpenCode's models, Claude Code's models (its
  `claude`) and Codex's (its `codex`). A provider in use (a slot, an agent, a task waiting on it, a run or a run-out in
  the last 7 days, or a cap) comes first, by its week's tokens. The others are under **Other providers (N)**, closed here: each
  with its models (the ones its CLI lists) and dashes for the numbers, so nothing is shown as used that is not. Each one has
  its cap cell too (as on Limits, below), so a cap can be set before the provider is used.
- **Which models a list offers.** pi's list holds every model of every provider it has a login for; Shepherdr offers the ones
  its `enabledModels` (in pi's settings) names, in the order those patterns name them. To offer more of a provider's models,
  name them there, or with a glob: `nvidia/**` offers every NVIDIA model (in this reading a single `*` stops at the `/` inside
  an id, so `nvidia/*` does not reach `nvidia/mistralai/…`). A provider with a catalog of its own (OpenRouter) is listed by
  pi only for the models `enabledModels` names, so a model named there shows in the menus within a minute. Each CLI's
  list is asked again as soon as the files it is made from change, and every 6 hours anyway: pi's models.json, auth.json
  and settings.json; Codex's config.toml; OpenCode's opencode.json and opencode.jsonc (config folder) and auth.json (data
  folder); Antigravity's settings.json; and each CLI's install (its path and when it changed). Claude Code's list is asked
  again when its install changes. OpenCode's list is what `opencode` has enabled.
- **Configured, and now**: how many role slots point at it, as primaries or backups (its roles, and its spaces, in the
  tooltip), and what runs on it now: live agents (working ones counted apart), tasks waiting to start on it, and tasks
  waiting to be reviewed by it.
- **Used**: the tokens and calls of the last 5 h, 24 h and 7 d, one line each ("5 h 237k · 12": tokens, then calls; the
  full words and pi's estimated cost are in the line's tooltip). The windows are whole hours: the hour a window starts in
  counts whole, so "5 h" is 5 to 6 hours.
- **Run-outs**: how many a provider had in the last 7 days, the last one (its reason, when, and its reset when the provider
  gave one), and whether it is **out right now**: until its known reset, or until its return watch sees the primary back, or
  until a call of it goes through after the run-out. A reset that has passed says nothing of now, to that mark or to a new
  start of it.
- **Quota**: each provider's quota windows, read as [Quotas](#quotas) says: each window that has not refilled, with its share
  used and a thin bar, when it refills in this machine's time, where the figure came from and how old it is (read 7 min
  ago), an estimate's tag, a failed read's reason (the figure stays the last good one), and the hint that asks for a key
  (Command Code's opens Secrets). A provider with no read and no figure shows —. Refresh quotas sits above the table.

**Warnings** come first, each with what to do in words, and a **Change…** that opens the cell it names (a setting change), or
**Hide**. Hide keeps it off the list for this browser session only (it is back in a new one). The rules:

- a role whose **primary and every backup** sit on providers that are out right now (a risk);
- every role of a space on **one cloud provider**, with no backup on another (a note; a local server is not warned about, as it has no quota);
- a backup on the **same model** as its primary on a cloud provider: when the primary runs out, the backup does too (a note);
- a provider that **ran out twice in 7 days** (a note);
- a window of a provider **at or over its warning share** (`quota.alertAt`) that has not refilled: what is left, when it
  refills, and the two cells that use the provider most, the top one under Change… (a note; a risk at 100 %);
- a plan that two harnesses share (OpenCode Go, under pi and under OpenCode) is **one** window warning naming both, as
  `OpenCode Go (pi and OpenCode): 5 h is at 148%: over its limit.`, not one for each row;
- **several working agents on one local model with no cap**: counted, and a note asks for a cap (`models.maxAtOnce`; Change… opens
  its cell). At its cap, a note says which tasks wait for the model (or its provider), and how many run there now.

**What is an estimate.** The tokens and the calls are what the logs say each model call used. pi's cost is its own catalog
estimate for each call, shown as "≈ $… estimate": it is never a bill, and a provider whose logs carry no cost shows none.

**What is kept, and for how long.** Each call is counted once, however often its log is read (a resumed session copies the
calls before it into its new file, and those are not counted again). The first read after the update reads every log of
Shepherdr's agents from its start (the backfill, once: until it is done the summary says so). Calls are kept 35 days, run-outs
60 days. A run-out alert, below, is the only thing that is sent.

**Run-outs and alerts.** A turn a provider cut off because its allowance or its credit is used up (a "usage limit", a "resets
…" time, or a 402 "Insufficient account funds") is a **run-out**: it is kept with its time and model, and the agent's
backup takes over as before. The first one of a provider that was fine before alerts you once: the title says "OpenCode Go
ran out", the body names the chat it cut off and the reason; the others while it is still out do not. A reset the provider gives is read
into the moment the allowance comes back, whatever form it takes — an ISO time (shown in this machine's time, with its
zone name), a clock ("resets 2:10am": today, or tomorrow once today's has passed; a zone the CLI names beside it, such as
"(Europe/Oslo)", is the one read), a date with its clock ("resets Nov 6, 11:59am") or a wait from now ("resets in
1h3m51s") — and that moment is what ends the mark: from it on the provider is not out any more, so a new task may start on
it before the return watch has asked it. OpenCode's own run-outs are the same: its "Go usage limit
exceeded" or "Free usage limit reached" (a `provider.quota` error) and a provider's "Insufficient balance".

### Profiles

A **profile** is a named snapshot of the models of this machine's levels: Everywhere, this machine and each space (the home
space too), every role's CLI, model and effort, backups included. Saved with limits, it also holds Max tasks, the most at once per model (this machine's or Everywhere's) and Merge
train. Each key keeps its own value at each level, and **not set here** where a level sets nothing, so applying a profile
restores exactly what was saved. Nothing else is copied: the rest of Settings is left as it is.

The bar above the Routing table names the profile in force: the one the settings match, or **Custom** once they match none. Its
menu applies a profile, saves the current settings as a new one, undoes the last apply, and renames or deletes profiles
(Manage profiles). `profiles.json` in Shepherdr's home keeps them (not in any repository); a worker keeps none, the main
machine does.

- **Apply** shows what it would change first, level by level (`Tasks · Primary · Agent: pi → Codex`, `not set → 4`), what
  would hold it back, and what it leaves out. It writes the difference through the same check as Settings, **all of it or
  nothing**: a value a level refuses (a model its CLI no longer has, say) stops the whole apply, nothing is written, and the
  preview says which. A half-applied profile would be a night with a day's CLI, so it is never written. Re-save the profile
  to fix it.
- **A space added since the save** is left as it is; **a space removed** is skipped, and the preview names it.
- **Waiting tasks.** When a task, reviewer or backup setting changes, the question **Apply to the tasks already created?** follows
  once, for the spaces it reaches (as for a change in a table cell). On the command line, `--apply-waiting` answers it; without
  it the line says how many would change.
- **Undo.** Before each apply, the values it changes are kept as an undo point (the last five). **Undo last apply** puts
  them back, where they still read as the apply left them: a setting changed since is left as it is, and the undo says so.
- **Save over a name** asks first. A name is one line, at most 40 characters, not `Custom`.

For example, a night setup for the local model, and a day setup for the cloud ones:

```sh
shepherdr profile save day                  # by day: the cloud models, backups on
# tonight, in Settings → Models or with shepherdr set: tasks on the local Spark model, no backups, a lower cap
shepherdr profile save night --limits       # the models and Max tasks / the most at once per model / Merge train
shepherdr profile apply night --apply-waiting
# in the morning
shepherdr profile apply day --apply-waiting
shepherdr profile list                      # which one is in force, and the undo point
shepherdr profile preview night             # what applying it would change now
```

`shepherdr profile show <name>` says what a profile sets, at each level; `rename <name> <new-name>` (quote a name with spaces)
and `delete <name>` keep the list tidy; `undo` does what the screen's undo does.

#### Schedules

A profile can apply itself at a time: a **schedule** is a rule (every day at 22:00, on weekdays at 8:00, on some days) and
the profile it applies. Each profile may have several. The rules are the ones Autopilot's heartbeat and automations use: a
time rule in the time zone Settings sets (time.zone), written as an RRULE or as "once 2026-11-20 9:00". Shepherdr keeps them
on the profile, in `profiles.json`.

- **Manage profiles** (the bar's menu) lists each profile's schedules in words, with its next and last run: **Change**
  (days, time, waiting tasks, on), **Turn off** or **Turn on**, **Remove** (asked first), and **Add a schedule…**. The bar
  says what comes next under the profile in force: "Next: night at 22:00, then day at 08:00".
- **Also the waiting tasks** (off by default). Off: the apply changes the settings, and only new tasks take them. On: the
  tasks already created that have not started (queued, To do, scheduled) take the profile's task and reviewer settings
  when the schedule applies, exactly as the apply-to-waiting question would make them, without asking.
- **It applies like a manual apply.** The same all-or-nothing check, the same undo point (Undo last apply puts it back), and
  the same skipped and added spaces. A refused setting stops it, and nothing is written.
- **Where it runs.** On the main machine only: a worker keeps no profiles and applies none. Shepherdr checks every minute.
- **Where the note goes.** Each run leaves a card in the home space's chat: "Applied night, due Today 22:00: 3 settings
  changed. Undo last apply puts them back." A refused apply also sends one alert, "night was not applied", so it is seen
  without opening the chat: one per refused run, never one every minute.
- **A time it was off for.** When Shepherdr starts, a rule that came due while it was off applies its latest due time, once,
  and the card says it was due while Shepherdr was not running. Earlier times it missed are not applied, nor applied
  one by one: a burst of profiles after a night off is never what the schedule meant. The one left out is named in the card.
- **Two rules at the same time.** When two are due in the same minute, the one defined later wins (a new rule counts as
  defined when it was made, or when its rule or its on switch last changed). The other is left out, and the card says so.
  Shepherdr does not refuse overlapping rules when they are saved: two profiles at 22:00 are a mistake the card points out.
- **A refused apply is not retried in a loop.** It is reported once, with what was refused, and its next due time tries
  again. A rule switched off, or one switched on again, is not caught up: it counts from when it came back.

For example, the night and day setups from above, switched by the clock:

```sh
shepherdr profile schedule night "daily 22:00" --waiting   # tonight's setup at 22:00, the waiting tasks too
shepherdr profile schedule day "daily 8:00" --waiting      # the cloud models again at 08:00
shepherdr profile schedules                                # both, numbered, with their next runs
shepherdr profile schedule-off night 1                     # one is kept, not applied
shepherdr profile unschedule day 1                         # removed; the profile stays
```

The rule words are `daily 22:00`, `weekdays 8:00`, `weekends 9:30`, `mon,fri 16:00`, `once 2026-11-20 9:00`, or an RRULE
(`FREQ=DAILY;BYHOUR=22;BYMINUTE=0`). A profile with one schedule takes `schedule-off night` with no number; with more, the
number from `shepherdr profile schedules`. With the two above, the card comes at 22:00 each day with the night setup, and
at 08:00 with the day one, and the bar says which of them is next.

## Limits

Settings → How Shepherdr runs → Models → **Limits & usage** puts every limit of this machine in one place: the machine's own,
each space's, and each provider's and model's, with the live numbers beside them, and what each provider has used. What waits
now is the [Queue](#queue) tab's. (It was Settings → Limits, a page of its own; the name Limits opens this tab.) It writes the same settings Settings
writes, at the same level: nothing new is stored, and a cell's value is the one Settings shows for its row. The profiles bar is on
the Routing tab (a profile saved there includes the limits by default). It reads the view when it opens, at once after a write
made here, and otherwise at most once every two seconds while something changes; a hidden tab reads nothing, and reads once
when it is shown again.

- **Requests**, beside the usage: what each provider and model made in a period you pick, from Shepherdr's own usage ledger
  (`usage.json`: the calls of this machine's agents, read from their logs, kept 35 days). The column's header names the
  period (`Requests · Today`, `Requests · Thu 3 Dec`, `Requests · Thu 3 Dec – Fri 4 Dec`), and each cell reads the model's
  tokens, then its requests and the CLI's own cost estimate (pi's, and OpenCode's) where its log gave one (`17.4M` / `616 requests`, `2.4M` /
  `143 requests · ≈ $0.13`). A provider's row is its models added up, so the two never disagree; a row with no call in the
  period reads `—`, and a cost no log recorded shows nothing (never a `$0`).
- **The period**, above the table: **Last 35 days** (all the ledger keeps, and its default), **Last 7 days**, **Today**,
  **Yesterday**, a single **Day** picked from a date, or a **From–to range** of two dates. A day or a range is summed on the
  server, in the machine's own time zone (`time.zone`), from that day's midnight to the next one's; each hour's bucket
  counts whole, so a call at 23:59 is that day's — and in a zone whose offset is not a whole hour (India, Newfoundland), the
  one hour that straddles local midnight counts whole in both days. Days before the ledger's window are not offered (each date input's own
  first and last day are the window's), and the line under the control says how far back it goes. The page keeps its choice
  in the browser, so a reload lands on it.
- **Every CLI the same way**: the column comes from what each CLI's reader records in the ledger, so Claude Code, Codex, pi,
  OpenCode and Antigravity all show their requests and tokens; a CLI whose log carries no cost shows none, and one that
  records no usage at all (nothing of it ran here) reads `—`. The numbers are this machine's own agents only: another app's
  requests to the same provider are not seen.
- **Usage beside the caps.** Each provider's row has its **Usage**: each window of its quota read, with its share used as a
  bar and when it refills, where the figure came from and how old it is, and a failed try's reason (the figure stays the last
  good one); the same lines as the Summary's Quota column. A provider with no reading says **No reading**, once, on its own
  row, and its models say nothing. Per CLI: Claude Code has its own `/usage` (`quota.claude`); Codex has none; pi has
  Command Code's account read on its Command Code provider (it needs `COMMANDCODE_API_KEY` in Secrets, and says so, with a
  button to Secrets, until it is there) and OpenCode Go's estimate on its OpenCode Go provider, and its local servers have
  none; OpenCode has the same OpenCode Go estimate on its OpenCode Go provider, and Zen and the rest have none; Antigravity has
  none. The [Quota settings](#quotas) line above the table holds the switches that turn a read on.
  Each bar has a **mark at the quota switch point** (this machine's, and each space's own that differs, each titled with its
  level), and where a window is at one the provider says what that level does now: `New starts go to backups until Thu 5:29 AM ·
  5 h window at 86%` (an estimate says so, and with no refill time it says until a fresher reading is below it). See
  [Quota switch](#quota-switch).
- **Kept short.** The models with no limit of their own or covering them, no sub-limit in a space, nothing running or held on
  them and not out fold into one line per CLI (`14 models with no limit · Show`, then Hide). A **search box** finds a model
  or a provider by name or key, listing the quiet ones it finds without their fold.
- **What the lists of available models leave out is not listed.** For a CLI whose [available list](#available-models) is set
  (`claude.models`, `codex.models`, `pi.models`, `opencode.models`, `agy.models`; a CLI whose list is `all` is drawn exactly as
  before), a model the list does not offer (it leaves it out, or the name is outside what the list picks among: a model pi
  does not enable, one no CLI lists any more) is no row, and a **provider none of whose models is available** is not drawn.
  What such a model or provider still says (a cap, a slot, usage in the week, a run-out) is behind one closed line in its CLI's
  group, **`12 models not on the available list · Show`** (then Hide), listing each as `provider · model` with its cap to
  change or take away, and a provider with no available model that has a cap or usage of its own as one more entry
  (`pi · NVIDIA API · no model of it is available`). A search that matches one lists it there with no line to open, so a stale
  cap can be found and removed. **Something running now, or a task held, on a model the list leaves out always shows**: it is
  a row where it always was, marked `· not on the available list` in the warning colour, and not counted in the line. The
  words under the line point at **Move blocked models here…** on Available models, and a button opens that tab. The Summary
  tab follows the same rule, and the **+ column** of the Spaces table does not offer what the lists leave out (a column that
  already names one keeps its words). The Routing table's pickers and the restart sheet offer the available models only, as
  [Available models](#available-models) says. A CLI whose list is `none` is drawn the same way and more completely: no
  provider of it is a row whatever it holds (even one with only a cap of its own), the CLI's own default (`Codex default`) is
  behind the line like any model, and it is a marked row only while an agent runs on it.

- **Every limit has three choices**: No cap, Blocked (0) or Limit: N (see [Most agents at once](#models)); a task count's 0 reads
  `0 · starts none`, and a blocked model's cell `blocked · 0 allowed`, in the warning colour.
- **Machine** (rows: Everywhere, this machine). The columns are **Max tasks working at once** (`machine.maxTasks`; beside
  it, `now 7 of 9 working, 2 wait on you`; 0 starts no task here), **Wait while CPU load is over** (`machine.startLoad`; now, the 5-minute load
  against the cores), **Wait while CPU pressure is over** (`machine.startPressure`; now, the pressure), **Wait while memory
  pressure is over** (`machine.startMemoryPressure`) and **Wait while I/O pressure is over** (`machine.startIoPressure`),
  each with the pressure now (`no pressure reading` on a machine that has none, as macOS), **Wait while memory is over**
  (`machine.startMemory`; now, the memory in use), **Wait while swap is over** (`machine.startSwap`; now, the share of swap
  in use, or `no swap`), and **Start one task at most every** (`machine.startEvery`). **Merge
  train** (`merge.train`) is a column here only when Everywhere sets one; the spaces read it otherwise. Under the table,
  **Alerts** (collapsed) holds the four thresholds the coordinator is told by (`machine.alertLoad`,
  `machine.alertMemory`, `machine.alertDisk`, `machine.alertHerdr`), each with its number now: they only tell, as above. The
  swap, memory-pressure and I/O-pressure columns tell too: a machine short of memory or I/O past one of them for 2
  minutes is news once (and again once every one of them is back well under), as a CPU load is, so a machine holding
  every new start says why.
- **Spaces** (one row per space of this machine, listed in queue order; home only when it sets one of these keys itself). **Priority** (the space's `space.priority`; a number, or off) comes first, with ↑ and ↓ buttons that move a space up or down among the numbered ones: ↑ swaps its number with the space above it and ↓ with the space below, writing only the values that change; ↓ on the last numbered space clears its number, so it goes back to by age; ↑ on a space with no number puts it last among the numbered ones, in one write, and its ↓ is off. A space with no number keeps none until you give it a place. Two spaces with the same number have no order between them here (this table keeps the order it lists them in; their tasks go by age), so a swap of two equal numbers would leave the list as it was and two different ones could carry a row past the numbers between them: while any two numbered spaces share a number, a move gives the numbered spaces 1, 2, 3, … in their new order instead, still writing only what changes. A number outside 1 to 200 is no place at all to the queue, and the arrows treat it as a space with no number. A move is one action, sent whole or refused whole, and every arrow is off until it answers, so two quick taps cannot take each other's place. The keyboard works them too (Tab to a button, Enter or Space), as does touch. One line under the table says it: `A space with no number goes by age, after the numbered ones.` **Max tasks** of the space
  (`space.maxTasks`; `2 of 3 working · 1 held`; the `1 held` under the space's name is a button to the [Queue](#queue) tab) and **Merge train** (`merge.train`). Then one column per provider or model
  that a `models.maxAtOnce` entry names at any level (`models.maxAtOnce` is in [Most agents at once](#models), above); **+
  column** adds one from the providers and models Shepherdr knows. A column added with no entry yet stays in this browser
  until its ⋯ removes it. A cell is the space's **sub-limit** for that provider or model: its own entry, with its own runs
  counted now (`1 of 2 at once`). A cell with no entry of its own says `machine's total applies (4 at once)`, or `no
  sub-limit` when the machine sets none. A sub-limit sits inside the machine's total: it never raises it.
- **Providers and models**. Each provider with a cap, an agent, a run or usage, with its models under it (OpenCode's providers
  too, under OpenCode's heading: `OpenCode Go`, the free `OpenCode Zen (free)` models, `NVIDIA API`, a local `ollama`, each as its own row). **Other providers (N)**,
  open here, lists every other provider a CLI offers on this machine (the same list as the Models summary, see
  [Summary](#summary)): `NVIDIA API`, `AMD TokenLab` and the rest, each with its models and the cap cell of its own, so a cap is
  set before the provider is used; once it has one, it moves up with the providers in use. **Max at once** is the
  machine's total for the row (the cap of [Most agents at once](#models), set at this machine or Everywhere; its sub-limits show
  under it). Beside it: **running now** by role (tasks, coordinators, the advisor, reviewers), the tasks named after their
  count, each id a button that opens it (`3 tasks POL-313 POL-314 POL-315 · 1 coordinator`), **held**, **out now** (until
  when), and the **quota**, read only (the details are in Models). A local server is marked local.
  **Blocked providers are listed last.** Every provider whose own cap is 0, or every model under it blocked (a CLI's 0
  counts as blocking every model of the CLI), moves to a final part at the bottom of the section under a quiet heading,
  `Blocked · 0 allowed`: each row there keeps its cap cell and its editor, and names its CLI (`pi · Anthropic API`) where no
  harness heading sits above it. Inside a provider, the models that can run come first and the blocked ones follow;
  beyond that, the order is the same as for every other row (in use, then idle; the usual CLI order). A cap change moves a
  row to its part as soon as the page reads it, but never while an editor, a menu or a bulk dialog is open: the order is
  held while you work, and moves when the last one closes. A CLI whose every provider is blocked shows only in that part;
  its line of models the lists leave out stays with its CLI's part above, not inside the blocked part, drawn under the
  CLI's heading.
- **Bulk.** A column's ⋯ → **Set for every space…**: for Max tasks and Merge train, each space's own value, or **Everywhere,
  and reset the spaces** (each space and this machine lose their own, so every space reads Everywhere's); for a provider's or
  model's column, the same number as each space's sub-limit, the other entries kept. A provider's ⋯ → **Clear every space's
  sub-limit**. Both ask first and write one space after another; a refusal stops them, and the spaces written before it stay.
- **Phones** draw one card per section, per space and per provider, with the same editors under each line; a provider's
  card, and each of its models' lines, carries the same **Requests · <period>** figures under its usage.

**The order between spaces** comes before any limit: a task marked first in line, then the space's `space.priority`
(numbered spaces first by their number, spaces with none after them), then how long it has waited. A held task's row
names what is truly ahead of it, as `Waiting for the machine · 4 ahead, of lyvora-app and lyvora-site`. The order is
strict while the first space can start a task; its Max tasks cap leaves room for the others, and a space held for its
own cap or model is stepped over. The Spaces table, `shepherdr space list` and the engine's line read one comparator
(`shared/space-order.ts`), so the three never disagree, and a stored value that is no number from 1 to 200 is no place
at all. Reviews waiting for a free reviewer follow the same order.

**The order in which the limits hold a task** (the row names the first one that holds it): the machine's slots
(`machine.maxTasks`); the machine's load, pressure and memory, and whether herdr answers; the space's own models out and its
cut-off tasks that go back first; the space's cap (`space.maxTasks`); the model's cap (`models.maxAtOnce`: the machine's total,
then the space's sub-limit). A first in line passes the load and the spacing but never the slots, the caps or a herdr that does
not answer, as [tasks](tasks.md) says.

**What is not seen.** A cap counts this machine's own agents and coordinators only (the runs of [Most agents at once](#models),
above): a request from another app or script on the same server is not counted, so a server that serves them too needs a lower
cap. Another machine's tasks are not in this machine's caps, and its numbers are on its own Settings.

## Queue

Settings → How Shepherdr runs → Models → **Queue** is what waits now and why, the whole line of this machine, read only (it was the
top of Limits & usage). Its tab carries the number of tasks held for room, as Summary's carries its warnings, and no number when none is
(the number is the `held` of the summary the page already reads for those warnings, so it costs no read of its own).
It is its own read of the server (`queue-view`), apart from Limits & usage's (`limits-view`): the Limits read adds up every model's
usage, which the queue never needs, so opening this tab does not pay for it. Like the Limits tab it reads when it opens, at most once
every two seconds while something changes, and not while the browser tab is hidden (once, when it is shown again). What you opened in
its sections is kept in this browser (`queue:open`; the folds the list kept as `limits:waiting` while it was part of Limits & usage are
read where there is none yet, so nobody's are lost).

- **Waiting now**. The whole line of this machine: every task that has not started, or waits to go
  on, and why — not just the ones held for room. The count line names every kind that has any: **held for room**, **queued
  after other tasks**, **scheduled**, **waiting for a go** and **merges waiting**. Above the groups, one line per space reads
  how many of its tasks work, are held and are queued. **Held for room** is open first; the other sections start closed and
  the page remembers what you opened. Its groups are the held tasks by what holds them, each with its count and its limit
  now: **machine slots**, **this machine set to 0 tasks**, the **machine's** load, pressure or memory (or herdr that does not
  answer), each **space's cap** (and each **space set to 0 tasks**), each **model's cap** (with the chain it waits on), **every
  model blocked (0 allowed)**, **every model of a space out**, and the **cut-off tasks** that go back to work first. Within
  them the tasks are numbered in the order `release()` starts them — first in line, then the space's priority, then age —
  taken from the engine, never sorted again on the screen; the number is the task's place in the whole held line, so a
  group may read 2, 5, 9. **Queued after other tasks** has a group per space in queue order,
  each task with the engine's wait line (`After SHE-58, SHE-57`); a task whose chain ends at one you can act on names it
  (`After SHE-58, which waits for your reply`) and a line counts them all, each id a button that opens it (`12 tasks wait
  behind 1 task that needs you: SHE-58`). **Scheduled** shows when each starts, soonest first; **Waiting for a go** shows To do tasks with since when;
  **Merges waiting** shows what each merge is behind. A group shows its count and its first ten rows with **Show all N**; a
  phone draws one card per group. Then the questions waiting for the advisor and the review rounds waiting for a reviewer.
  A task's id opens it; nothing here starts, stops or reorders a task.

## Quotas

Settings → Models → Limits & usage has one closed line above its providers' table, **Quota settings**, that says its state in
words (`reads Claude Code, Command Code, OpenCode Go (estimate) · warn at 80% · switch off`; a space's own switch point is
named). Opened, it holds the **Quotas** section (it is not a page of its own): a switch for each quota read, and the share
at which Shepherdr warns, Everywhere only, and the [quota switch](#quota-switch) as a table. Each read runs on the main
machine; a worker shows that it reads nothing here.

- **Claude Code** (`quota.claude`, on by default): Claude Code's own `/usage`, in one short `claude -p /usage` run (every
  ten minutes, and at start). The run is **sealed by bubblewrap** (`bwrap`): the whole disk read-only, a throwaway `/tmp`, so
  nothing it does can write your settings or your login. Without bubblewrap nothing is read, and the cell says so: install it
  with `sudo apt install bubblewrap`. A login that ends within the hour is **not read** (a sealed run cannot save a renewed
  login): the next Claude Code run renews it, and the read waits for that. Only the percentages and the reset times are kept,
  never the output or the login. Its windows: **5 h** (the current session) and **Week** (the week, all models, or a model's
  own week when Claude Code gives one). Its reset words are UTC and shown in this machine's time. A Claude Code that is not
  installed or not signed in says so.
- **Command Code** (`quota.commandcode`, on by default, read only where its key is): its account's windows and credits. The
  key is **`COMMANDCODE_API_KEY`**, added in Settings → Secrets (Everywhere). Without it nothing is requested, and the cell says
  "Add COMMANDCODE_API_KEY in Settings → Secrets to read Command Code's quota", with a button to that page. The key goes to
  Command Code's API as a bearer token and nowhere else: it is in no reason, figure, alert or log. The read is the account
  check and the credits, with a 15 s limit for the whole read; a part the API leaves out is left out, never shown as zero.
  The read follows the MIT package `pi-commandcode-provider` (Copyright (c) 2025 Pat Woz), credited in its code.
- **OpenCode Go** (`quota.opencodeGo`, on by default): an **estimate only**. OpenCode does not tell its quota, so nothing is
  read. Shepherdr's own ledger gives the tokens and pi's cost of each window (the last 5 h and the week), counting every call of
  `opencode-go` made from pi and from OpenCode, each row counting its own calls (the plan's estimate is their sum, shown on both
  rows; OpenCode Zen's calls are not in it), and where the ledger
  holds run-outs, a **learned limit**: what the window before each run-out held when OpenCode Go ran out (the latest three
  shown, "ran out at ~980k tokens · ≈ $0.42 est. in 5 h on Wed 3:14 PM"). The lowest learned limit is the cap, and the
  current window's use is a share of it, tagged **estimate**. No run-out yet: the usage alone, with no share. It is worked out
  on each look and needs no call to anyone.
- **Refresh quotas** reads each provider that is on, now, at most **once a minute per provider**. Otherwise each read runs every
  ten minutes by itself.
- **A failed read keeps the last good figure**, with its age, and says why ("Last read failed 3 min ago: Claude Code is not
  signed in."). A hint (no bubblewrap, no key) says what to add and is not a failure. A read that stops on its own is said
  as "The read stopped unexpectedly."
- **Warn when a provider is at** (`quota.alertAt`, 50 to 95 %, or off, 80 % by default): a window at or over that share
  alerts **once**, to the home chat, with what is left and when it refills ("Claude Code is at 84%" · "5 h window: 16% left,
  and it refills Fri 3:00 PM."). It alerts again only after that window has refilled (its refill time has passed or a new
  window is over the share), or after it fell under the share. The same window is in the summary's warnings, once for the plan. Off: no alert
  and no warning here; a run-out still alerts.
- **Local models** (spark, radeon, avell, dell, and OpenCode's lmstudio and ollama) have no quota: none is read. OpenCode Zen
  (free) has none either: its row shows its usage and no quota.

The figures and what alerted are kept in `usage.json` in Shepherdr's home, so a restart shows the last figure and does not
alert twice.

```sh
shepherdr set quota.claude off          # no Claude Code read (its figure stays as it was)
shepherdr set quota.commandcode off     # no Command Code read, even with the key
shepherdr set quota.opencodeGo off      # no OpenCode Go estimate
shepherdr set quota.alertAt 80%         # warn at 80 %, the default
shepherdr set quota.alertAt off         # only a run-out alerts
```

### Quota switch

A backup used to take over only after a provider error, a cap or a run-out. The quota switch makes a **new start** leave a
provider **before its quota is used up**: an entry of a chain whose provider has a usable reading with any window at or past the
threshold is skipped for the next entry, until that window refills or a fresher reading is below it. It applies to a new start
of every role (a task, a coordinator, a reviewer round, the advisor) and to a takeover after a cut-off. It is a table in the
Quota settings line, with a row for Everywhere, this machine and each space, edited and reset like the other limits (a space inherits
the machine, and the machine Everywhere), so a low-priority space can leave a provider at 60% while another goes on to 90%.

- **Switch to backups at** (`quota.switchAt`, 10 to 99 %, or off; **off by default**, so nothing changes until it is set): the share
  of a window at which a new start leaves its provider.
- **If no entry can start** (`quota.switchLast`): when the threshold alone keeps every entry of a chain from starting.
  **Use it anyway** (the default): the first entry held only by the threshold starts, so the threshold never stalls a task.
  **Wait for the refill**: the task is held like a run-out (`Waiting: pi · opencode-go at 142% (Week, switch 80%)`, its title and
  card say the window, the switch point and the refill) until a window refills or a fresher reading is below the threshold.

Which reading covers which model is the one the Usage column shows: Claude Code's `/usage` for Claude Code models (the
subscription login only: an API-key login shows no plan limits, so it is never skipped, and another login of
`accounts.json` has its own reading), Command Code's account read for pi's `commandcode` models, and OpenCode Go's estimate for the
`opencode-go` models of pi and of OpenCode (called an estimate wherever it is said). Codex, Antigravity, pi's local servers and
OpenCode Zen have no reading, so they are never skipped. The reads run on the main machine: a worker machine has none and skips nothing.

A reading **decides only when it is usable**, and anything doubtful leaves the start alone (it fails open): its switch is on, its
last read neither failed nor gave a hint (no key, no bubblewrap), and it is **not stale**. The reads run every ten minutes, so a
read figure older than **25 minutes** (two missed reads and a slow one) is ignored; an estimate is worked out at each look and is
never stale. A window that refilled since its read says nothing of now.

- A hard reason comes first: an entry that is also full, out or blocked is skipped for that, not as quota.
- **Running agents are never touched.** A start by hand, a relaunch and the restart sheet ignore the threshold (the provider is
  your choice there).
- [When the primary is back](#when-the-primary-is-back) never sends work back to a primary at or past the threshold: the way
  back waits for the reading to fall, whatever "If no entry can start" says.
- When a read finishes (a figure, a failure or a hint), or any of these keys changes, the waiting tasks decide again.
- A chain cell and the chain editor mark an entry at its level's switch point like a run-out (`quota 86% until Today 14:00`,
  `quota 142% (estimate)`), and the Summary warns when a role's whole chain is at its space's switch point (a risk where the
  space waits, a note where it uses the first entry anyway).

```sh
shepherdr set quota.switchAt 80%                      # every space leaves a provider at 80 %
shepherdr set quota.switchAt 60% --space lyvora-app   # a low-priority space leaves it sooner
shepherdr set quota.switchLast "wait for the refill" --space lyvora-app
shepherdr unset quota.switchAt --space lyvora-app     # follows the machine, then Everywhere again
shepherdr set quota.switchAt off                      # the default: only a run-out, a cap or an error moves a start
```

## Backup agents

Settings → Agents shows each role's chain, the backups with the primary, under the role's own rows, as one cell in a Chain
sub-block (indented, under its own small heading): the tasks' under Tasks, the coordinators' under Coordinators, the
advisor's under Advisor, the reviewer's on How tasks work. It opens into the chain editor Models → Routing has, at the
level the page edits. Each backup is a CLI with its own Model and Effort — the coordinators' pair reads the tasks' pair until you set its own.
They go in when an agent can't go on (signed out, out of allowance, its provider still down after the retries, or a
model that keeps cutting it off with an error that passes by itself: a rate limit or an overload twice in 30 minutes,
or once with a wait stated longer than a minute; only where a backup can take over, otherwise the retries run their
1, 2, 4 and 8 minutes as before): a
task's agent keeps its worktree and branch, a coordinator's tasks go on as they are, and either way it happens once,
so a backup that keeps failing waits for you. After a handover for an error that passes by itself the model it left is
held out for 15 minutes (longer if the provider stated a longer wait), by its own name, for every new start and every way
back on this machine: its chain's wait says `<model> out`, and a backup of the same provider is not held with it.

- **Backup** under Tasks (`task.fallback`, Codex unless set, or off): the CLI a task's backup goes in on — the task's own
  `task add --set task.fallback=…` first, then its space's, this machine's and Everywhere's.
- **Backup** under Coordinators (`coordinator.fallback`, off unless set): the CLI a coordinator's backup goes in on — its
  space's own, then this machine's, then Everywhere's. Another machine's coordinator follows its own machine's settings.
- **Backup model** and **Backup effort** under Tasks (`backup.model`, `backup.effort`, default): the tasks' backup's own pair, read at the most
  specific level that sets it — a task's own `--set backup.model=…` (or `backup.effort=…`), else its space's, else this
  machine's, else Everywhere's. Where it is default, a backup starts on the model and effort the agent it backs up ran
  on, when the backup's CLI has them.
- **Backup model** and **Backup effort** under Coordinators (`coordinator.fallbackModel`, `coordinator.fallbackEffort`, default): the
  coordinators' backup's own pair, set at the same levels, so that it can be on a CLI other than the tasks' one and on a
  model that CLI has. While it is at default it reads `backup.model` and `backup.effort`, so every configuration in use
  keeps its meaning and its row shows the value it reads, saying it comes from the tasks' backup.

A model no backup that reads it can take — at the level it is set and every level below that reads it — is refused when
you set it in Settings; one a backup's CLI lacks where it goes in, such as one set for a single task with `--set`, or one
the other role's backup can take while the coordinators' pair follows it, is not used there, so that backup doesn't go in
and its chat says why (and its Model row says so too). Effort it lacks becomes the nearest it takes. Only a backup that
changed the CLI is a takeover; the same CLI again keeps the session it had. A task's backup goes in once (a start that
fails leaves a later one to try again); a coordinator's once, until you start it again yourself. A takeover that a restart
of Shepherdr cuts short (an update while the backup was starting) is taken again once the new Shepherdr is up, about 15
seconds after it starts: for the same cut-off, from the same place in its chain of backups (the caps choose again), unless the task was stopped or ended meanwhile, or the
coordinator's space is gone.

A backup on the CLI the agent already runs starts that CLI again on the Backup model and effort and resumes its own
session, so nothing is lost; another CLI takes the work over — a task's with its brief, its branch and the chat so far, a
coordinator's chat with its open tasks and its chat so far, which changes who you talk to — and the card in that chat says
who went in and why. A backup that isn't installed, or set to a model its CLI doesn't have, doesn't go in: the chat says
why. Each value shows where it comes from, with Reset to the inherited one, like every other setting.

### A chain of backups

Each role's backup is the first of a chain: **Add a backup** in the chain's editor (Models → Routing, or the Chain block under
a role on Agents and How tasks work: Tasks, Coordinators, Reviewer, Advisor) adds the next under its last one, up to ten, each with its own CLI, Model and Effort
(Backup 2, Backup 2 model, Backup 2 effort …). A full chain (a primary and ten backups) refuses one more with the reason.
The keys of Backup 2 to 10, by role (its CLI, its model, its effort):

| | Tasks | Coordinators | Reviewer | Advisor |
|---|---|---|---|---|
| Backup 2 | `task.fallback2`, `task.fallback2Model`, `task.fallback2Effort` | `coordinator.fallback2`, `coordinator.fallback2Model`, `coordinator.fallback2Effort` | `reviewer.fallback2`, `reviewer.fallback2Model`, `reviewer.fallback2Effort` | `advisor.fallback2`, `advisor.fallback2Model`, `advisor.fallback2Effort` |
| Backup 3 | `task.fallback3`, `task.fallback3Model`, `task.fallback3Effort` | `coordinator.fallback3`, `coordinator.fallback3Model`, `coordinator.fallback3Effort` | `reviewer.fallback3`, `reviewer.fallback3Model`, `reviewer.fallback3Effort` | `advisor.fallback3`, `advisor.fallback3Model`, `advisor.fallback3Effort` |
| Backup 4 | `task.fallback4`, `task.fallback4Model`, `task.fallback4Effort` | `coordinator.fallback4`, `coordinator.fallback4Model`, `coordinator.fallback4Effort` | `reviewer.fallback4`, `reviewer.fallback4Model`, `reviewer.fallback4Effort` | `advisor.fallback4`, `advisor.fallback4Model`, `advisor.fallback4Effort` |
| Backup 5 | `task.fallback5`, `task.fallback5Model`, `task.fallback5Effort` | `coordinator.fallback5`, `coordinator.fallback5Model`, `coordinator.fallback5Effort` | `reviewer.fallback5`, `reviewer.fallback5Model`, `reviewer.fallback5Effort` | `advisor.fallback5`, `advisor.fallback5Model`, `advisor.fallback5Effort` |
| Backup 6 | `task.fallback6`, `task.fallback6Model`, `task.fallback6Effort` | `coordinator.fallback6`, `coordinator.fallback6Model`, `coordinator.fallback6Effort` | `reviewer.fallback6`, `reviewer.fallback6Model`, `reviewer.fallback6Effort` | `advisor.fallback6`, `advisor.fallback6Model`, `advisor.fallback6Effort` |
| Backup 7 | `task.fallback7`, `task.fallback7Model`, `task.fallback7Effort` | `coordinator.fallback7`, `coordinator.fallback7Model`, `coordinator.fallback7Effort` | `reviewer.fallback7`, `reviewer.fallback7Model`, `reviewer.fallback7Effort` | `advisor.fallback7`, `advisor.fallback7Model`, `advisor.fallback7Effort` |
| Backup 8 | `task.fallback8`, `task.fallback8Model`, `task.fallback8Effort` | `coordinator.fallback8`, `coordinator.fallback8Model`, `coordinator.fallback8Effort` | `reviewer.fallback8`, `reviewer.fallback8Model`, `reviewer.fallback8Effort` | `advisor.fallback8`, `advisor.fallback8Model`, `advisor.fallback8Effort` |
| Backup 9 | `task.fallback9`, `task.fallback9Model`, `task.fallback9Effort` | `coordinator.fallback9`, `coordinator.fallback9Model`, `coordinator.fallback9Effort` | `reviewer.fallback9`, `reviewer.fallback9Model`, `reviewer.fallback9Effort` | `advisor.fallback9`, `advisor.fallback9Model`, `advisor.fallback9Effort` |
| Backup 10 | `task.fallback10`, `task.fallback10Model`, `task.fallback10Effort` | `coordinator.fallback10`, `coordinator.fallback10Model`, `coordinator.fallback10Effort` | `reviewer.fallback10`, `reviewer.fallback10Model`, `reviewer.fallback10Effort` | `advisor.fallback10`, `advisor.fallback10Model`, `advisor.fallback10Effort` |

The new one starts on the CLI of the one before it; Off takes it out. They
go in turn: where the agent on Backup 1 can't go on either, Backup 2 takes over, the same way (the same CLI resumes its
session, another CLI takes the work over with the handover), each once, and past the last one it waits for you. One
that is off, isn't installed or is set to a model its CLI lacks is passed over for the next. A backup reviewer's chain is
the brief's Reviewer line, each in turn for that round only; the advisor's is tried in turn on a question. A task's
own `task add --set task.fallback2=…` wins in its chain, as for Backup 1. `shepherdr show` lists only the ones on. The
way back still asks the primary alone: an agent on any backup of the chain starts again on the primary once it answers,
and its chain is whole again for the next time; every model of a role has run out once its last backup is cut off too.

## Models by priority

A task's priority (`normal`, `high` or `critical`: [tasks](tasks.md)) can pick the models that run it. In the app this is the
**Priority** tab of Settings → Models (Settings → How Shepherdr runs → Models → Priority; it was a page of its own, **Models by
priority**, until it became a tab), described next; the keys under it are the same ones `shepherdr set` writes. For `high` and
`critical` this section holds a whole chain of its own for the tasks' agents and another for their reviewers: a primary and
up to ten backups, each with its CLI, Model and Effort, the shape every role's chain has ([a chain of backups](#a-chain-of-backups)).
`normal` has no keys here: its chain is the Tasks and Reviewer rows above, which every task follows that no priority names
a chain for. The keys, by role and priority:

| | Tasks · High | Tasks · Critical | Reviewer · High | Reviewer · Critical |
|---|---|---|---|---|
| Primary (its CLI, its model, its effort) | `task.high.agent`, `task.high.model`, `task.high.effort` | `task.critical.agent`, `task.critical.model`, `task.critical.effort` | `reviewer.high.agent`, `reviewer.high.model`, `reviewer.high.effort` | `reviewer.critical.agent`, `reviewer.critical.model`, `reviewer.critical.effort` |
| Backup 1 | `task.high.fallback`, `task.high.fallbackModel`, `task.high.fallbackEffort` | `task.critical.fallback`, `task.critical.fallbackModel`, `task.critical.fallbackEffort` | `reviewer.high.fallback`, `reviewer.high.fallbackModel`, `reviewer.high.fallbackEffort` | `reviewer.critical.fallback`, `reviewer.critical.fallbackModel`, `reviewer.critical.fallbackEffort` |
| Backup 2 | `task.high.fallback2`, `task.high.fallback2Model`, `task.high.fallback2Effort` | `task.critical.fallback2`, `task.critical.fallback2Model`, `task.critical.fallback2Effort` | `reviewer.high.fallback2`, `reviewer.high.fallback2Model`, `reviewer.high.fallback2Effort` | `reviewer.critical.fallback2`, `reviewer.critical.fallback2Model`, `reviewer.critical.fallback2Effort` |
| Backup 3 | `task.high.fallback3`, `task.high.fallback3Model`, `task.high.fallback3Effort` | `task.critical.fallback3`, `task.critical.fallback3Model`, `task.critical.fallback3Effort` | `reviewer.high.fallback3`, `reviewer.high.fallback3Model`, `reviewer.high.fallback3Effort` | `reviewer.critical.fallback3`, `reviewer.critical.fallback3Model`, `reviewer.critical.fallback3Effort` |
| Backup 4 | `task.high.fallback4`, `task.high.fallback4Model`, `task.high.fallback4Effort` | `task.critical.fallback4`, `task.critical.fallback4Model`, `task.critical.fallback4Effort` | `reviewer.high.fallback4`, `reviewer.high.fallback4Model`, `reviewer.high.fallback4Effort` | `reviewer.critical.fallback4`, `reviewer.critical.fallback4Model`, `reviewer.critical.fallback4Effort` |
| Backup 5 | `task.high.fallback5`, `task.high.fallback5Model`, `task.high.fallback5Effort` | `task.critical.fallback5`, `task.critical.fallback5Model`, `task.critical.fallback5Effort` | `reviewer.high.fallback5`, `reviewer.high.fallback5Model`, `reviewer.high.fallback5Effort` | `reviewer.critical.fallback5`, `reviewer.critical.fallback5Model`, `reviewer.critical.fallback5Effort` |
| Backup 6 | `task.high.fallback6`, `task.high.fallback6Model`, `task.high.fallback6Effort` | `task.critical.fallback6`, `task.critical.fallback6Model`, `task.critical.fallback6Effort` | `reviewer.high.fallback6`, `reviewer.high.fallback6Model`, `reviewer.high.fallback6Effort` | `reviewer.critical.fallback6`, `reviewer.critical.fallback6Model`, `reviewer.critical.fallback6Effort` |
| Backup 7 | `task.high.fallback7`, `task.high.fallback7Model`, `task.high.fallback7Effort` | `task.critical.fallback7`, `task.critical.fallback7Model`, `task.critical.fallback7Effort` | `reviewer.high.fallback7`, `reviewer.high.fallback7Model`, `reviewer.high.fallback7Effort` | `reviewer.critical.fallback7`, `reviewer.critical.fallback7Model`, `reviewer.critical.fallback7Effort` |
| Backup 8 | `task.high.fallback8`, `task.high.fallback8Model`, `task.high.fallback8Effort` | `task.critical.fallback8`, `task.critical.fallback8Model`, `task.critical.fallback8Effort` | `reviewer.high.fallback8`, `reviewer.high.fallback8Model`, `reviewer.high.fallback8Effort` | `reviewer.critical.fallback8`, `reviewer.critical.fallback8Model`, `reviewer.critical.fallback8Effort` |
| Backup 9 | `task.high.fallback9`, `task.high.fallback9Model`, `task.high.fallback9Effort` | `task.critical.fallback9`, `task.critical.fallback9Model`, `task.critical.fallback9Effort` | `reviewer.high.fallback9`, `reviewer.high.fallback9Model`, `reviewer.high.fallback9Effort` | `reviewer.critical.fallback9`, `reviewer.critical.fallback9Model`, `reviewer.critical.fallback9Effort` |
| Backup 10 | `task.high.fallback10`, `task.high.fallback10Model`, `task.high.fallback10Effort` | `task.critical.fallback10`, `task.critical.fallback10Model`, `task.critical.fallback10Effort` | `reviewer.high.fallback10`, `reviewer.high.fallback10Model`, `reviewer.high.fallback10Effort` | `reviewer.critical.fallback10`, `reviewer.critical.fallback10Model`, `reviewer.critical.fallback10Effort` |

**The tab.** It says in two lines what a priority is and where a task gets one (its coordinator may raise or lower it, and
so can you from the task's ⋯ → **Priority…**; [tasks](tasks.md)), then holds one table, named *Models by priority*. Its rows are the levels Routing
has (Everywhere, this machine and its spaces, the spaces that set nothing folded into one line, a card per level on a
phone); its columns are the four chains above, **Tasks · High**, **Tasks · Critical**, **Reviewer · High** and **Reviewer ·
Critical**. Each cell is drawn and edited by the same cell and editor as Routing's chains (the same steps, the same marks
for a CLI that is not installed or is blocked, the same Insert above, Move, Remove, Add a backup and **Set for every
space…**), so Routing grows no column for any of it and Models → Summary, Profiles and the warnings still count Normal's
rows only. What is particular to a priority:

- A cell that follows Normal reads **Same as Normal**, faint when the row above gives it, and has no Reset (nothing is set
  there to take back). Open it and its Agent is the only control: pick a CLI and the cell has a chain of its own (a primary
  and no backups, one is added with Add a backup), strong where that row sets it.
- A cell with a chain of its own shows its steps, and one **Reset** takes the **whole chain** back to what the level above
  gives (at Everywhere, to Same as Normal): its primary, model, effort and every backup, in one save.
- Everything is written at the row's level, like any other setting, and the question "apply to the tasks already
  created?" is asked after a change to a priority's chain as after Routing's, and reaches only the waiting tasks of that
  priority (a started task's agent is not moved by it, and its reviewer follows from its next review round).
- **Replace a model…** and **Make this the default…** work on these chains too (Replace lists the slots with their
  priority and role: `vm-str · Tasks · High · Backup 1`). **Set for every space…** is each chain's own menu item.
  **Copy this space's models to…** copies Normal's rows only: a priority's chain is a choice a space makes for itself.
- A model that is not available, a blocked or out CLI and a full cap are marked on a priority's step exactly as on
  Routing's, and **Insert above** and **Move** are off on a cell that follows Normal (it has no entry to move).

Each is set at Everywhere, a machine or a space, and shows where its value comes from, with Reset to the inherited one,
like every other setting. They are yours alone: `shepherdr set` and `unset` on any of them are refused for a coordinator's
chat and for a task's agent, so neither picks the models a task runs on (every other key stays as it was for them), and
the same goes for the limit on what a coordinator may raise, `coordinator.maxPriority` (with the Coordinators' rows at the top of this page).

- **Same as Normal** is each priority's default and the value of its primary CLI (`task.high.agent`, `task.critical.agent`,
  `reviewer.high.agent`, `reviewer.critical.agent`) until you pick a CLI. While it is, the priority names no chain: the
  rest of its keys are ignored (`shepherdr show` leaves them out) and its tasks run exactly as `normal` ones do, Normal's
  backups included. Pick a CLI and the priority has a chain of its own, and then it has **its own backups only** — one that
  is off is off, never Normal's.
- A backup's CLI is **off** unless you pick one, and the primary's model and effort are `default` (the CLI's own), as in
  every other chain. A model or effort is refused when the CLI it goes with does not have it, as for any other role; the
  CLI of the tasks' primary must be one a task can run on, and the reviewer's one of the reviewers.
- **What wins.** What `task add` or **Start with…** chose for one task (`--agent`, `--model`, `--effort`, `--reviewer`,
  `--reviewer-model`, `--reviewer-effort`, `--set`) beats its priority's chain, which beats Settings' own for its space,
  machine and Everywhere. A task's own backup keys (`--set task.fallback=…`) beat its priority's backups.
- A task whose agent is resolved while it waits (held, queued, scheduled or To do) follows a change of its priority and a
  change to its priority's keys; one that has started keeps its agent, and its reviewer follows from its next review
  round. Answer yes to the question after a change here (or `shepherdr set … --apply-waiting`) and it reaches only the
  waiting tasks of **that** priority, never a `normal` task or one of another priority; a change to Normal's own rows
  reaches the waiting tasks that read Normal's chain, those of a priority that follows Normal included.
- The model lists (`<cli>.models`, `none` too), `models.maxAtOnce` and the quota switch apply to a priority's models as
  to any other, and the way back ([When the primary is back](#when-the-primary-is-back)) keeps an outage per chain: a task
  on a priority's chain goes back to *that* chain's primary. Models → Matrix, Summary and Profiles still show Normal's
  rows and keys only; this section's are set on the Priority tab or with `shepherdr set`.

### Models kept for a priority

`models.minPriority` keeps a model for a level: a model kept for `high` runs only the tasks at `high` or `critical`, one
kept for `critical` runs only the `critical` ones. It is enforced by the engine wherever a task's agent or reviewer gets a
model: its start and resume, a backup taken after a cut-off, the way back to a primary, a priority move, and the reviewer's
round. For a task below the model's level the model counts as blocked for that task alone, like a `0` in
`models.maxAtOnce`: the chain skips to its next backup, and when no model of the chain is allowed the task waits, held as
*blocked*. Its row, `task list`, `task show` and the Queue tab say so: `Haiku 5.5 is kept for high priority and above`
(`kept for critical priority` for a `critical` entry). A task at or above the level runs on it as it always has; the caps,
quotas and outages still apply on top.

- **Only the task's own level.** The rule reads the task's priority (`normal`, `high`, `critical`), not its space's or its
  coordinator's: a coordinator and the advisor have no priority and are outside it.
- **Lowering a running task** moves nothing mid-turn; its next start, resume or backup obeys the rule. Raising it starts
  the held task at its next start.
- **The human's choice wins, with a warning.** Start with… (or Start now) on a kept model runs on it, and the dialog says
  so; `shepherdr task add --agent/--model/--reviewer` by the human does the same. A coordinator's `task add` that names a
  kept model for the task's level (its agent, its reviewer, or a backup it sets) is refused with the reason: the task's
  priority is the human's to give.
- **Where a kept model sits in a chain a lower level follows.** A kept model in Normal's Tasks or Reviewer rows is a risk
  warning in the Summary, and in the Priority tab's section, naming the chain and the slot (`Tasks primary in the Normal
  chain`). When High follows Normal's chain (it has none of its own), a model kept for `critical` is warned there too.
- **Scope.** Set at Everywhere, this machine or a space like its neighbours: a space reads its own value, else the
  machine's, else Everywhere's. Agents already running on a kept model keep running; the rule is read at each start.
- **Each CLI names its models its own way**: `claude/claude-haiku-5-5` (Claude Code), `claude-ceo/claude-haiku-5-5` (a
  Claude Code profile), `pi.anthropic/claude-haiku-5-5` (pi), `opencode.opencode-go/…` (OpenCode), `agy/…` (Antigravity),
  `codex/…` (Codex). A provider or a single-account CLI names all of its models.

## When the primary is back

A backup takes over by itself when the primary can't go on; this is the way back. Settings → Agents → **When the
primary is back** (`backup.watchReturn`, in a group of its own at the end, Back to the primary: it applies to every backup above;
Everywhere, for a machine or for a space, the most specific one set wins)
asks the primary now and then whether it answers again, and then:

- **go back** (the default): each agent still on the backup — each task's, the coordinator's — and each one cut off for
  good on the primary itself (it had no backup, its backup couldn't start, or the backup ran out too and it waits for
  you) starts again on what Settings name for its role, once it is idle: never mid-turn, never a paused task, never one
  asking you something (a question, a plan, a choice). The same CLI resumes its session; another takes over with the
  chat so far (a task's: its brief, commits and changes too), as a restart does, and a start that had gone wrong is
  over once it starts. Its chat gets a card ("Back on the primary model, which answers again: …", or "Started again on
  …: its provider answers again") and the agent is told why it was started again; one alert per return. A task takes a
  free slot as a new one would (Settings → the machine → Max tasks working at once, and its space's cap if it has one), so a night's worth of them comes
  back a slot at a time, and while some still wait for one no new task of that space starts ("Waiting: cut-off tasks
  go back to work first"). The ones still busy follow on later passes, a minute apart, without asking the primary
  again while its answer is fresh (a quarter of an hour); after that it is asked again first, and while some can't go
  back yet (a pause of days) each answer makes the next question wait twice as long, up to four hours. Each chat once
  per outage, and one pass at a time, so no agent is started twice. Going back gives the backup its one go back: the
  next time the primary runs out, the backup takes over again.
- **Every model out.** When the backup is cut off too, or there is none, a new task of that space waits instead of
  starting only to be cut off as well ("Waiting: every model ran out"), until the primary answers; the tasks already
  cut off then go back first.
- **Cut off before it was kept.** A chat cut off for good, or still on the backup that took it over, that no outage
  covers (cut off before Shepherdr kept outages, or whose note was lost) is taken in on the watch's next pass: its
  primary is asked at once, as its cut-off is old, and it goes back like any other. Each cut-off or takeover once per
  server run, and never one the way back already started again.
- **tell me**: nothing switches. One card in each chat still on the backup says that the primary answers again and how
  to go back — `shepherdr restart <task or space>` (or ⋯ → Restart agent) for a task or a coordinator, and for a
  reviewer `shepherdr set reviewer.model <id> --space <name>` — and an alert, where your Notifications let one through.
- **off**: it never asks.

`on`, this setting's other value before going back by itself came, reads as **tell me**.

What it goes back to is always what Settings name for that role now, never what ran before: a model you set by hand is
the primary from then on. To lean on a backup for a while, leave Settings as they are and let the backup take over by
itself; going back undoes it once the primary answers. A role whose Settings name the harness its agents run on has
nothing to come back to, and is never asked.

- **When it asks.** After a takeover for a reason waiting can't fix (out of allowance, signed out, a model that is not
  there, a provider's refusal — never an error that passes by itself, whose handover holds only the model for 15 minutes
  and is taken in as an outage once that is over), the primary is first asked three minutes later
  (a burst, such as a free-usage 429, often clears in minutes), and while it still doesn't answer each wait doubles — six
  minutes, twelve, twenty-four — up to four hours, the longest — with a fifth of the wait either way at random, so two
  roles rarely fall due together and a provider that is out for good is never hammered. A reset the provider named for its
  allowance (its run-out's reset, above) is one moment it is asked at whatever the wait says: it comes, the primary is
  asked then, once, and a failure after it sets the next wait again. A probe is one tiny request
  through that
  CLI: one line in, one word out, no tools, a hard timeout. Claude Code and pi are asked with their coding assistant's
  prompt and the person's MCP servers and settings left out, and keep no session; pi does load its own extensions, which
  is how a provider one of them adds (a pi package) is asked at all. Codex runs in its read-only sandbox with its own
  config, and may keep its rollout file. OpenCode's headless runs leave their session in its history (see [OpenCode](#opencode)). An agent of this machine at work on that very model, with no cut-off of its own
  and none in that outage for two minutes (a turn already under way when the provider began refusing may still be
  working a while), is the answer itself, and nothing is asked — and no probe runs beside work on the model it asks: the
  next pass, a minute later, asks once that work is over. A model is this machine's, not a space's: one answer for it frees
  every space and role waiting on it, so a probe in one space unlocks the others at once (and is not asked again for
  them), each still going back on its own setting and its own count of returns, and a space whose watch is off is never
  written into. An answer only counts until that model refuses a chat again, whichever space: an answer older than the
  newest cut-off is no answer, and the machine's own work only answers an outage whose own two minutes are over. One
  cut-off after another keeps the schedule of the first: a night of them never puts the question off. One at a time,
  and not at boot: the first look comes a minute after Shepherdr started, so an outage kept from before a restart, its
  wait long over, is asked then. It is nobody's turn: no chat line, no herdr pane, no agent's secret, and its own
  failure is silent for you — no card, no alert, nothing to answer, nothing of its words in a chat (the server's log says why, for
  the day it needs explaining — an option its CLI is too old to know shows up there too).
- **Never a loop.** A role and space go back by themselves at most three times a day. A primary that runs out again
  each time leaves the next return to you: its chats get the tell me card instead, saying so, and a day later the count
  starts over.
- **Which roles.** The tasks' agents and the coordinators, each as Settings name its primary — the tasks' pair, the
  coordinators'. The reviewer has nothing to move: Shepherdr never starts one, and every review asks the primary
  reviewer first and falls back only when it can't run (the brief says so), so going back is already what each review
  does. With **tell me**, a backup reviewer being set is what Shepherdr knows of a reviewer whose primary can't run:
  while one is set at a level of Settings (with Review on, on a harness of its own: another CLI, or another model or
  effort) the primary reviewer is asked, and the card in the space's chat names `reviewer.model`, where the backup
  reviewer's own model is `reviewer.fallbackModel`; one a coordinator set for a single task (`task add --set
  reviewer.fallback=…`) is that task's, and is not watched. A backup reviewer set Everywhere is one alert, and one card
  in each space's chat, since each space reviews with its own Settings.
- **What it never does.** It never writes a setting and never chooses a model: going back is a restart on what Settings
  name. It never asks another machine's models (the record lives in this machine's `returns.json`), never asks a CLI
  that isn't installed here, never asks one Shepherdr has no silent one-shot for (only Claude Code, Codex, pi, OpenCode and Antigravity have
  one), and it is never part of the takeover's decision.

## Advisor

A task's agent or a coordinator often waits on a question you can't answer well: a choice between libraries, a design
trade-off, what a test failure means. Settings → Agents → **Advisor** (`advisor.agent`, `advisor.model`,
`advisor.effort`; off until you set one, Everywhere, for a machine or for a space) names a model that answers them,
and **Backup** (`advisor.fallback`, `advisor.fallbackModel`, `advisor.fallbackEffort`) the one that answers where it
can't run at all, as every other role has one. A change of the advisor applies at once to every task, running ones included:
each question is advised with the advisor Settings name when it is asked, so there is no waiting task to apply it to, and
the question about the tasks already created never comes up for it (`shepherdr set advisor.* --apply-waiting` is refused).

- **On your word.** Each question card the advisor can take — a choice card, one question of the CLI's own question
  tool, a plan — shows **Ask the advisor** beside Dismiss. Its answer comes back as a card of its own: what it picks (or
  its words), why, and which model said it, with **Send it** (the question is answered as you would, in your name) and
  **I'll answer myself** (the question stays as it was).
- **By itself.** A question nobody answered goes to the advisor once it has waited **Answers for you after**
  (`advisor.after`: 2 min unless set; off never sends one by itself). A sure answer goes to the agent at once, named as
  the advisor's (`from="The advisor"`), with a card in the chat (what it answered and why) and an alert. A task's plain
  question in words (its last words ask you something, and nothing else holds it) gets an answer in words the same
  way. A plan is never sent by itself: it only ever gets a suggestion.
- **When a coordinator asks for it.** A space's coordinator consults the advisor itself with `shepherdr advise
  "<question>" [--choice "<label>" …] [--desc "<label>=<one line>"] [--other] [--multi] [--note "<what you said you
  want>"]`: a question in words, or a choice between options. It does when you ask for the advisor's view ("ask the
  advisor what it recommends"), or to bring you a decision with a recommendation attached. Only a coordinator may, on
  any of the five CLIs (one of its own commands, run with no permission prompt; a task's agent and a call outside
  Shepherdr are refused), and only where the space has an advisor set. It needs no card, which matters because your words
  after a card close it, and its Ask the advisor with it. The command returns at once and the run goes on behind it:
  the same advisor and backups, the same caps (a run holds a slot of its model, and one that finds every harness full
  waits and is asked again), and one run at a time (a consult queues behind a run in progress instead of being refused,
  and a coordinator may have three open at once). The advisor reads the space's folder and the coordinator's chat, with no
  task brief, and `--note` is what you said you want, which outweighs its own reading. A consult ends as a card in the
  coordinator's chat for you (`The advisor recommends: “…”. <why> (<model>)`, `The advisor leaves this to you: …` or
  `The advisor could not answer: …`) and the same words as Shepherdr's hidden news to the coordinator, which says it is a
  recommendation and that you decide, unless you told it to follow the advisor. It answers no card and sends nothing to
  any agent but that news, and the advisor's own rules stay (read only; what only you decide, and anything it is unsure
  of, is left to you). Each consult is kept in `advice.json` as `consult:<id>` and counts in the model's row of Settings
  → Models → Ranking like any other question; one that waits for room is listed under Models → Queue.
- **When its asker has moved on.** A question whose asker has moved on is left to you, with no run and a card that says
  so; it is checked before the run and again at the moment of sending, which may be minutes later. A turn alone is no
  sign of it: a coordinator is woken all day by Shepherdr's own news (a task's card, a merge, a heartbeat) while its
  card still waits on you, and such a turn changes nothing. The asker has moved on when you or another agent wrote to
  it after the question (what closes a card), when it said more after plain words (they were its last), or when it
  asked something newer in a turn that began after the question (cards asked together are all still open).
- **What it never decides.** A permission, a terminal's own screen, a provider's cut-off, a start that went wrong or a
  login are never its to answer, and it leaves to you — a card says so, and the question keeps waiting — anything it
  is not sure of, and anything that would decide a permission, deleting or losing work, force-pushing, changing
  Settings, secrets or credentials, merging past "ask me first", spending money or a paid plan, or what touches a live
  site or other people.
- **Caps.** The advisor's runs count toward models.maxAtOnce like a task's: the first harness of its chain (its primary,
  then its backups in order) with room under the caps and not out runs the question, and holds a slot of its model for
  the run. A run that gives no answer falls to the next harness that has room, each harness once for that question. When
  every harness left is full or out, nothing runs: the question **waits**, and its card names each one that is full or
  out, in words (`The advisor waits: pi · spark/qwen3.8-flash-next-mlx4-mtp-tensorfold (4 of 4 at once), Codex (default) (out until 17:00)`).
  It is asked again by itself as soon as a harness has room (looked at with every health look, and when an advisor run
  ends), and the human's Ask the advisor asks it again at once. A question answered meanwhile is never answered by the
  advisor: it is closed as yours. The wait is not a time limit: the advisor's own timing (Answers for you after) decided
  when it was first asked, and the wait goes on from there.
- **How it runs.** One headless run per question, read only: Claude Code with Read, Grep and Glob only, pi with its
  read, grep, find and ls tools, Codex in its read-only sandbox; no MCP servers, no session kept, no agent's secret,
  in the task's worktree (a coordinator's folder for its own questions), for at most eight minutes. It reads the
  question and its options, the brief, the chat so far and the repository, and ends with one line of JSON: its pick or
  words, why, and whether it is sure. One question at a time, each once (`advice.json` keeps what it was asked, a coordinator's consults too).

## Alert command

Shepherdr pushes its alerts to the installed web app (Notify). Settings → Notifications → **Alert command**
(`alerts.command`, Everywhere or for a machine; off unless set; at a space's level the page shows its machine's, under
"Alert command · its machine", and writes there) also tells a command of yours what waits for you on that machine: your own notifier, a
Telegram bot or a desktop notification. Each wait of Needs you — a question, a plan, a choice, a permission or another
screen of a CLI's own, a task that needs you — that is still open **Tell it after** (`alerts.after`: 10 s unless set;
30 s, 1, 2 or 5 min) after Shepherdr first saw it runs the command once; one answered sooner runs nothing, and one that
opens again is a new wait. It is the same for an agent of every CLI — Claude Code, Codex, pi, OpenCode and Antigravity:
what it asks through Shepherdr, its CLI's own questions and screens as Shepherdr reads them, and a task that waits on you
with no card — so a CLI with no notifier of its own (OpenCode, Antigravity) is told of as well.

A card or question stops waiting on one rule everywhere (Needs you, its counts, the app badge, alerts, answers from an
alert and the chat's open cards alike): the human's own words after it, hidden notes on a page included, another agent's
message that reached the agent after it (a relay it takes as its prompt, as POL-442's did), or a pick answered from the
app; never Shepherdr's own news. This is the raw rule in `chats.ts` (`openPosted` / `openQuestion`), which every reader
shares. The agent's own words after its card and a card of Shepherdr's leave it waiting.

- **How it runs.** Through `sh`, as `<command> <title> <message> <key>`, so `~` and words of your own work
  (`shepherdr set alerts.command '~/.local/bin/notify-operator' --machine`). The title says who asks and what
  (`Shepherdr · POL-12 · Which store for the outbox?`, `… · Plan to approve`, `… · Needs you`); the message's first line
  is its space and task (`lyvora-app · POL-12: Pick a store`, or `lyvora-app · its coordinator`), then its options or
  what it waits with. For a question the advisor will answer by itself (a choice, not a plan, with **Answers for you
  after** set) the alert waits: it tells only when the advisor hands the question back, fails or waits for room — with
  the advisor's reason in the message — or when the advisor has not finished a minute past that time, so one that hangs
  cannot swallow the alert. A question the advisor answers tells nothing at all. Everything else says when the advisor
  would answer (`If you don't answer, the advisor answers for you at 14:32.`). The key is its own for each wait.
  Shepherdr never waits for the command; one that fails says so in its log.
- **When a wait ends.** **Done command** (`alerts.doneCommand`, also Everywhere or for a machine, off unless set) is
  told once when a wait you were alerted about ends — answered, answered by another agent's relay, answered by the
  advisor, or the task moved on. It runs as `<command> <key> <how it ended>` with the same key the alert got, so your
  notifier can mark the message it sent (`shepherdr set alerts.doneCommand '~/.local/bin/notify-operator --done'
  --machine`). A wait answered before its delay, or while the command was off, ends nothing; a failure of this command
  is logged and never brings a wait back.
- **What is told.** A coordinator's waits are left out where its space's Notify is Off; a task's are told either way, as
  its pushes are. What was told is kept (`~/.shepherdr/wait-alerts.json`), so a restart of Shepherdr tells nothing
  twice; while the command is off, what waits counts as told, so turning it on tells what comes next, never a backlog.
- **Your CLIs' own notifiers.** While it is set, every agent Shepherdr starts, of every CLI, has `SHEPHERDR_NOTIFIES=1`
  in its environment, so a notifier of your own that runs inside the CLI (a Claude Code hook, a pi extension) can stand
  aside for Shepherdr's agents and you are told once. An agent started before it was set has it from its next start.

## Idle agents

An agent Shepherdr runs keeps its herdr pane, its CLI process and its memory for as long as its chat lives, however
long it sits idle between messages. Settings → Idle agents (Everywhere or one machine) parks them instead, so the machine
does not hold dozens of idle CLIs around the clock:

- **Park idle agents after** (`agents.idleClose`, 120 min): a task's agent idle this long — herdr shows it
  idle or done, with none of the background work that keeps its task at work still counting (the same read the task
  row uses) and no message waiting for it — has its pane and CLI closed, and whatever still runs under the pane is
  reaped with them. Its chat keeps reading its session, the task row and its chat say it is parked, and the next
  message to the chat starts it again on the same session, with the model and effort it ran on. When its model is
  at its `models.maxAtOnce` cap then, the message waits with it: the task reads Queued (`Waiting for a free slot of its
  model`, never Working), takes no slot of its model or space, and starts by itself, in turn, once the model has room,
  the words going in first. A start refused for another reason (the model is blocked, or the CLI would not start) is said
  in its chat, on the task and in the server log, and the words wait for your next message. Never parked: one at
  work or blocked, one asking you something (a card or its CLI's own question), one whose task is in a review round or
  on its way into main (checks, gate, merge — the machinery gives it its next word), and one with no session to come
  back to (claude and pi by their session id, opencode and agy by their mirror's name, codex by the uuid in its last
  log's name).
- **Park idle coordinators after** (`agents.idleCloseCoordinators`, off): a space's coordinator too, on the same rule.
  Off until you say otherwise: a coordinator parked starts again on its next message, but its space waits meanwhile.

Off on either row: agents of that kind run until their task ends or you restart them. `shepherdr status` says how many
agents are parked now.

## Dictation

Talk to type (the microphone beside the message box) records in the browser with `MediaRecorder`, sends the
recording to the machine that serves Shepherdr, and that machine writes it down with **whisper.cpp**: `ffmpeg` turns
it into a 16 kHz mono wav, whisper transcribes it, and the recording and the wav are dropped with the temporary
folder they lived in. The words come back into the message box to edit, at the cursor; Cancel drops them. It is the
same in every browser, which is why the browser's own speech recognition is not used: Android Chrome's types nothing
at all, silently.

Settings → Dictation (Everywhere or one machine) has what it needs:

- **Model** (`dictate.model`): the model file, `~/.local/share/shepherdr-whisper/ggml-base.bin` unless set elsewhere.
  It must be a multilingual model (`ggml-base.bin`, not `ggml-base.en.bin`), so one machine writes down more than one
  language. Download: `curl -L -o ~/.local/share/shepherdr-whisper/ggml-base.bin
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin`.
- **Language** (`dictate.language`): Detect it (whisper works the language out itself), English or Portuguese. A
  whisper language code (`es`) is also accepted.

whisper.cpp itself installs from the Ubuntu archive (`sudo apt install whisper.cpp`), which provides
`whisper-cli`; Shepherdr finds it on `PATH`, then at `/usr/bin`, `/usr/local/bin`, `~/.local/bin` and Homebrew's
prefix. A recording goes up at most 20 MB. When whisper.cpp, `ffmpeg` or the model is missing, the chat says so in
words — it never fails silently — and nothing of the recording is written anywhere.

## Private instructions

Settings → Private instructions has three small text fields: Coordinators, Task agents and Reviewers. Each uses the
existing Everywhere / machine / space picker and Reset. For each role separately, the most specific value set wins:
space > machine > Everywhere > empty. Values are not concatenated across scopes. Save an empty value to suppress
inherited rules for that role; Reset restores inheritance. Backup agents use Task agents' rules. Home coordinators
use their home space's settings, then the machine's and Everywhere's.

These are personal rules, stored in `~/.shepherdr/settings.json` (or `SHEPHERDR_HOME`), outside the shared repo.
They use the existing settings propagation to other machines: Everywhere comes from the main machine; each machine
keeps its own machine and space values. No repository `AGENTS.md`, `CLAUDE.md`, override file or worktree copy is
created or changed. Keep passwords, tokens and keys in **Secrets**, never here: this text is visible in settings,
agent prompts and session history. Agents must never copy it into git, task briefs, proof reports or GitHub.

Private rules supplement repository/team rules. Explicit human instructions and the task brief take precedence over
private rules. A conflict with team rules must be surfaced to the human, not silently resolved by replacing them.
Shepherdr's normal role prompt and skills still apply.

A new launch snapshots the role's current effective instructions. Claude Code and pi use the existing appended
prompt file; other CLIs receive the existing hidden initial prompt. Saving does not interrupt, restart or update an
already-running agent. Start a new agent or explicitly restart it to deliver changes: the chat's own ⋯ → Restart
agent… (`shepherdr restart <space|id>`) is the one that hands a running coordinator or task agent its new private rules.
`shepherdr restart --all`, and this machine's ⋯ in the spaces list, restarts only the coordinators whose agent, model or
effort moved in Settings — not one whose instructions alone changed — so it is no way to deliver these words; [the chat
page](chat.md) says what it does and does not touch. On resume, a changed prompt
is sent again for CLIs without an append flag; it says the new private snapshot replaces the previous one, including
when empty. This delivers words, not proof that a model read or obeyed them; old session history is still present.

Reviewers are started by task agents, not by a separate settings service. A task launch includes a clearly marked
reviewer-only snapshot and tells the task agent to pass that snapshot, privacy/precedence rules and repository rules
to every headless or subagent reviewer, without applying reviewer rules to itself or passing task-only private rules.
Changes to reviewer rules therefore need a new task agent or an explicit restart of the existing task agent too.

The CLI uses the same fields, for example:

```sh
shepherdr set task.instructions "Keep replies short." --space my-space
shepherdr set coordinator.instructions "Ask before adding tasks." --machine
shepherdr set reviewer.instructions "Pay extra attention to data loss."
shepherdr unset task.instructions --space my-space
```

Text is limited to 16,000 characters per field. These settings are not part of the saved task brief or its Settings
block, and are not per-task `task add --set` options.

## Extra Claude Code accounts

Extra Claude Code logins (separate `CLAUDE_CONFIG_DIR` directories, such as a personal and a work subscription) can be
declared in machine-local `<shepherdr-home>/accounts.json` (`~/.shepherdr/accounts.json` by default) and used as
first-class CLI aliases across Shepherdr:

```json
{
  "claude-work": {
    "base": "claude",
    "label": "Claude Code (work)",
    "configDir": "~/.config/claude-work"
  }
}
```

- **Fields.** Each key is the account id (`/^claude-[a-z0-9][a-z0-9-]*$/`, at most 32 characters, never a built-in CLI id).
  `base` must currently be `"claude"`, `configDir` is required (leading `~/` expands to your home directory), and `label`
  defaults to `Claude Code (<suffix>)` and must not collide with any built-in CLI name or another account's label.
  Invalid entries are skipped with a warning on startup.
- **Where it appears.** Each configured account appears right after `Claude Code` in Settings → Agents (tasks,
  coordinators, reviewers, advisors, and every backup slot `fallback`–`fallback10`), `Start with…` / `Restart agent…`,
  `shepherdr models`, and Settings → Models (its own quota toggle `quota.<id>`, `/usage` read, Limits/caps row
  `<id>`, `<id>/<model>`, Summary, and Ranking). One account running out of allowance marks only that account out and
  can fall back to another Claude login in the backup chain.
- **Isolation.** Launches, worktree trust, session discovery, background session tracking, live model/effort switches,
  headless reviews, return probes, advisor runs, and sealed `/usage` reads run with `CLAUDE_CONFIG_DIR` set to that
  account's `configDir` (and `CLAUDE_SECURESTORAGE_CONFIG_DIR` unset on spawned headless runs).
- **Other harnesses.** `pi` and `opencode` already separate providers natively (`pi.<provider>`, `opencode.<provider>`);
  `agy` uses a single fixed home (`~/.gemini/antigravity-cli`); `codex` uses `CODEX_HOME` (not installed here; the `base`
  field keeps room for it later).
