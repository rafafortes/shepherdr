// The view model every source (live herdr, demo) fills and the screen draws.
// Plain JSON both ways: the server sends a Snapshot and chat contents; the client sends Actions.
import type { BrowserNote } from './browser.ts'
import type { PriorityChange, PriorityLevel, RaisedLevel } from './priority.ts'
import type { LevelChainRole } from './priority-keys.ts'
import type { Task, TaskStatus } from './types/task.ts'

/** Status marks: red needs you, green ready, green turning ring merging, amber working, grey ring idle or to do, grey
 * clock queued or scheduled (its agent starts by itself at a time), grey check done, dashed ring unreachable. */
export type Status = 'need' | 'ready' | 'merging' | 'work' | 'idle' | 'scheduled' | 'queued' | 'todo' | 'done' | 'off'

/** regular, always the fallback: the coordinator does what the human asks; or Autopilot, a switch on top of it */
export type Mode = 'regular' | 'autopilot'

/** each mode, its name and what it means in a few words */
export const MODES: [Mode, string, string][] = [
  ['regular', 'Regular', 'Does what you ask'],
  ['autopilot', 'Autopilot', 'Works on its own'],
]

/** the longest name a space can be given, as Slack's channels */
export const NAME_MAX = 80

/** a machine's emoji as given: one emoji, its skin tone and joins kept; '' none; null anything else */
export function asEmoji(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const e = v.trim()
  if (!e) return ''
  const one = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(e)].length === 1
  return one && e.length <= 16 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(e) ? e : null
}

/** a space's name as Slack's channel rules have it: lowercase letters, numbers, hyphens and underscores, no spaces.
 *  What was typed, turned into one ("My Project" → "my-project"); '' when nothing of it is left */
export function slugify(name: string) {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, NAME_MAX)
    .replace(/-+$/, '')
}

/** why a space's name can't be (it breaks a rule, or another space on its machine has it), or undefined */
export function nameProblem(name: string, taken: string[] = []): string | undefined {
  if (!name) return 'Give it a name.'
  if (name.length > NAME_MAX) return `At most ${NAME_MAX} characters.`
  if (/[A-Z]/.test(name)) return 'Lowercase only.'
  if (/\s/.test(name)) return 'No spaces: use - or _.'
  if (!/^[a-z0-9_-]+$/.test(name)) return 'Only letters, numbers, - and _.'
  if (taken.includes(name)) return 'Another space on this machine has that name.'
  return undefined
}

/** A space: a folder on a machine with a name and its own coordinator, as herdr's spaces. Every machine has its home
 *  space (its home folder, ~), always first under it and never removed: its coordinator also keeps an eye on the
 *  machine, and the main machine's on every machine. Spaces are the only places with a chat. */
export interface Place {
  id: string
  /** its name, Slack-channel style ("my-project"), unique on its machine: the slug its links and commands use */
  name: string
  /** the machine it is on (its key: herdr's label for it) */
  machine: string
  /** the machine's home space */
  home?: boolean
  /** what its Tasks and Artifacts list: 2 its own; 1 its machine's (a home space); 0 every machine's (the main
   *  machine's home space, where there are more machines) */
  level: 0 | 1 | 2
  status: Status
  mode: Mode
  /** chat key of this space's coordinator */
  chat: string
  /** its machine can't be reached: when it went quiet, as shown ("14:02") */
  unreachableSince?: string
  /** its machine hasn't been reached yet since Shepherdr started (an update): what it showed last, while it connects */
  connecting?: boolean
  /** does its repo have a GitHub remote */
  githubRemote?: boolean
  /** herdr on its machine isn't answering, since then ("14:02"): its agents can't hear anything */
  herdrDown?: string
  /** Autopilot's Run now from this screen, on this machine's own places on Autopilot (never another machine's): 'ready'
   *  to wake its coordinator once, or the tap that waits ('queued') or whose wake runs ('waking'), where it is refused */
  runNow?: 'ready' | 'queued' | 'waking'
  /** its coordinator runs on other than what Settings for coordinators say now (the comparison its chat's hint makes):
   *  one of the coordinators `shepherdr restart --all` restarts, which the places list's own item counts */
  restart?: boolean
}

/** A machine, as a heading over its spaces in the sidebar: no chat, nothing to open. How it is doing shows on it and in
 *  its home space. */
/** a section of the sidebar that only organizes spaces: Pinned (id 'pinned') or one the human made (s:<id>), at the top
 *  (any machine's spaces) or inside a machine (its key: only its spaces) */
export interface Section {
  id: string
  name: string
  emoji?: string
  machine?: string
  /** the spaces in it, in order */
  spaces: string[]
}

export interface Machine {
  /** m:<its key>: what its spaces' order and its fold are kept under */
  id: string
  /** its key: herdr's label for it */
  machine: string
  /** the name the human reads */
  name: string
  /** the emoji the human gave it, before its name as a Slack section's (none: a server icon) */
  emoji?: string
  /** off: Shepherdr can't reach it */
  status: 'idle' | 'off'
  unreachableSince?: string
  connecting?: boolean
  /** how it is doing, sampled every 30 seconds */
  health?: MachineHealth
  herdrDown?: string
}

/** what Shepherdr measures on a machine, as one level each: a share of what it has (CPU: its 1-minute load over its
 *  cores, so over 100 means more work than cores) */
export type HealthLevel = 'ok' | 'busy' | 'over'

export interface HealthMeter {
  /** CPU, Memory, I/O (pressure, where the kernel gives it), Disk, GPU */
  name: string
  /** 0-100, or above for a CPU loaded past its cores */
  pct: number
  /** the numbers behind it, in a few words ("load 13.2 on 16 cores", "10 of 31 GB · swap 4 GB", "home 22% · /tmp 22%") */
  detail: string
  /** ok; busy: new tasks wait (start limit); over: past the alert limit, and the coordinator was told */
  level: HealthLevel
}

export interface MachineHealth {
  /** CPU, Memory, I/O (where the kernel gives a pressure reading), Disk, and GPU where the machine has one */
  meters: HealthMeter[]
  /** herdr answers */
  herdr: boolean
  /** tasks at work now, and how many may be (none: no limit by number) */
  working: number
  /** of those, the ones waiting on you: they keep their slot until they are answered */
  waiting?: number
  max?: number
  /** tasks Shepherdr holds until there is room, and why the first one waits */
  held: number
  heldWhy?: string
  /** when it was sampled ("08:41") */
  at: string
  /** the app.hosts setting is missing: only loopback works until it is set, with the command to set it */
  hostWarning?: string
}

/** The most characters a task's title may have: with its id it fits one line of the tasks list on a 390 px phone. */
export const TITLE_MAX = 32

/** The most characters an agent's status line may have: one line of a task row on a 375 px phone. */
export const STATUS_MAX = 40

/** A title measured 231 px at 16 px Inter on a 360 px phone, about 7.7 px a letter, so 30 characters (upstream
 *  #1354). Titles and status lines agents are asked for are at most this long, with examples. Only asked, never
 *  enforced: a title up to TITLE_MAX is still accepted and a longer status is still cut at STATUS_MAX, so an older
 *  agent's line still draws. Our list row also shows the task's id, so a 30-char title can still truncate there; in
 *  a task's chat header, where there is no id on the line, both 30-char lines read whole. */
export const ROW_MAX = 30

/** How old a working task's last status line may be, in minutes, before the row reads it as older. A task agent reports
 *  at least this often (its skill); a line past it — or past its own time left, whichever is sooner — is stale: the row
 *  shows its age instead of a time left that lies. */
export const STATUS_CADENCE_MIN = 5

/** The most characters a task's summary may have: what changed for the human, in two or three lines of its card on a
    phone. More detail goes in its agent's chat or its proof, the facts (PR, commit, checks…) in the record, not on the card. */
export const SUMMARY_MAX = 160

/** a summary and its facts line apart: older summaries carried it at their end ("… Facts: PR #3 · commit 1a2b3c4") */
export function splitFacts(said: string, facts?: string): { said: string; facts?: string } {
  const at = said.search(/(^|\s)Facts:\s/)
  if (at < 0) return { said: said.trim(), facts: facts?.trim() || undefined }
  const tail = said
    .slice(at)
    .replace(/^\s*Facts:\s*/, '')
    .trim()
  return { said: said.slice(0, at).trim(), facts: facts?.trim() || tail || undefined }
}

// The task view model lives in its own module (audit 2026-11-18, MAINT-04); this file stays the hub every module imports
// the view model from, so the re-export is all a caller sees.
export * from './types/task.ts'

/** An automation as a project's Tasks lists it: its name, when it runs, the task it adds */
export interface Automation {
  name: string
  /** its trigger in words: "Monday to Friday at 9:00 (Stockholm)", "When a task is merged" */
  when: string
  /** the title of the task it adds */
  what: string
  /** the brief of the task it adds */
  brief?: string
  /** off: paused */
  on: boolean
  /** its trigger as kept, for agents: its time rule (an RRULE, or "once …") and its event rules ("ready, merged") */
  time?: string
  events?: string
  /** its next runs by its time rule, in words ("Tomorrow 9:00"); none while paused or without one */
  next: string[]
  /** its latest runs, newest first: when (ms), and the task it added or why it couldn't */
  runs: { at: number; task?: string; error?: string }[]
}

/** A question card: built-in choice cards, a CLI's own menus, plans. */
export interface Choice {
  label: string
  description?: string
}

export interface Question {
  id: string
  title: string
  kind: 'Form' | 'Question' | 'Plan'
  /** Explicitly an ordinary question, never permission or approval. Missing means confirm. */
  ordinary?: boolean
  steps?: string[]
  /** CLI prompt context, read from its visible screen. */
  screen?: string
  terminal?: boolean
  /** A terminal checkbox prompt can be declined without enabling any of its choices. */
  reject?: string
  choices: Choice[]
  multi?: boolean
  /** an "Other" answer with free text */
  other?: boolean
  /** which choice needs a note to be sent (a plan sent back) */
  noteRequiredFor?: number
  /** no note box at all */
  noNote?: boolean
  to: string
  /** index of the choice sent, once answered; -1 answered without a pick */
  sent?: number
  /** answered without a pick: the words it was answered with (an Other answer, or the message that answered it) */
  said?: string
  /** answered without a pick, and not on the card: by a message in the chat, or in the CLI's own terminal */
  via?: 'chat' | 'terminal'
  /** the advisor can take it (Settings → Agents → Advisor): its card offers Ask the advisor */
  advise?: boolean
  /** closed without an answer, by its Dismiss (or Esc on it): the agent heard the person declined, never an answer */
  dismissed?: true
  /** no Dismiss on this card: a start's own screen, whose Esc would end the launch */
  noDismiss?: true
  /** who asks, when it is not the agent's own message ("Claude Code asks") */
  asks?: string
  /** answered on its other copy (a task's question and its copy in its space's chat): where, and a link to that chat */
  elsewhere?: { label: string; chat: string; name: string }
}

/** an artifact: what an agent shows beyond words, kept in its place and updated as new versions */
export interface Artifact {
  id: string
  title: string
  /** the place it lives in */
  place: string
  /** its latest version, and when that came (ms) */
  v: number
  at: number
  /** when that came, short ("2m"), and who made it ("SHE-56 agent") */
  when: string
  by: string
  /** who its Send, notes and messages go to: the agent that made the latest version, or the place's coordinator once
   *  that agent's task is over */
  keeper: string
  /** the check's picture of it, for the list */
  thumb?: boolean
  /** the chats its kept versions came from (a chat's ⋯ → Artifacts) */
  chats?: string[]
  /** newest first */
  versions: ArtifactVersion[]
}

export interface ArtifactVersion {
  n: number
  when: string
  by: string
  note?: string
  /** the version whose HTML it shows: one that only brought new data shows the HTML before it */
  html: number
  /** what it brought, when not a new page: only data, or only a title */
  what?: 'data' | 'title'
}

/** an artifact as posted in a chat: the version it came with. A message of its own (words posted with it come just
 *  before it), so it takes reactions and replies like any message */
export interface ArtifactPost {
  id: string
  v: number
}

/** how a reaction or a reply names an artifact: its title and the version posted ("Weekly board · v2") */
export const artifactQuote = (title: string, v: number) => `${title} · v${v}`

/** an artifact posted with words becomes a message of its own right after them, as a file does; a question that came
 *  with it goes after it, the last thing the chat waits on */
export const apart = (msgs: Message[]): Message[] =>
  msgs.flatMap((m) => {
    if (!m.artifact || !(m.text || m.question || m.file)) return [m]
    const { artifact, question, ...words } = m
    const card = { id: `${m.id}:art`, who: m.who, at: m.at, artifact }
    if (!question) return [words, card]
    return words.text || words.file
      ? [words, card, { id: `${m.id}:q`, who: m.who, at: m.at, question }]
      : [
          { ...card, id: m.id },
          { id: `${m.id}:q`, who: m.who, at: m.at, question },
        ]
  })

export interface Reaction {
  emoji: string
  by: 'me' | 'them' | 'both'
  /** sent while the agent shows a menu or is starting: waits like a typed message */
  pending?: boolean
}

export interface Message {
  id: string
  who: 'you' | 'agent' | 'peer'
  /** plain text (yours) or markdown (the agent's, and another agent's) */
  text?: string
  /** another agent's message to this one (`who: 'peer'`): who it says it is. The sender is only the name the sending
   *  side wrote, never verified, so the chat shows it without vouching for it: it is text, not the human's word */
  peer?: Peer
  /** "Answered “Rerun CI on main?”" */
  answered?: string
  /** answered on the question's copy in a space's chat: a link there */
  elsewhere?: Question['elsewhere']
  artifact?: ArtifactPost
  question?: Question
  reactions?: Reaction[]
  /** waits to go in: the agent shows a menu or permission prompt, or is still starting (a busy one takes it at once) */
  waiting?: boolean
  /** why it waits: a menu is up (typed text could pick an option), the agent is starting, or a CLI command waits for the
   *  turn to end */
  waitsFor?: 'menu' | 'start' | 'turn'
  /** an attached file: each one is a message of its own, right after the text it came with */
  file?: { name: string; path: string }
  /** the id the screen gave what you sent: it showed it at once, and this message takes its place */
  cid?: string
  /** what it answers: a short quote of that message, and its id while the chat still has it (a tap jumps to it) */
  reply?: ReplyQuote
  /** a thin "New session" divider before this message */
  newSession?: boolean
  /** Shepherdr's update card about a task, drawn as the card; its text ("SHE-4 is done: …") is what a reaction or a
   *  reply quotes */
  card?: UpdateCard
  /** a turn's tool steps, as a few rows in plain words, just before its last reply */
  activity?: TurnActivity
  /** an Autopilot wake's one quiet line: why it woke, and that it answered with nothing ("Autopilot woke · Run now ·
   *  nothing to report"): the chat draws it as a quiet row, never a card and never an alert */
  pilot?: string
  /** a secret the agent asked for (shepherdr secret ask): a masked box to give it in */
  secret?: SecretAsk
  at?: number
}

/** Another agent's message: everything the sending side said about itself, and nothing this machine proved. A name is
 *  what the sender wrote (a chat, a herdr agent name, a handle or a pane id); pane, space and task are there when that
 *  side said them or this machine knows the name */
export interface Peer {
  /** the sender's name as the screen shows it ("SHE-17 agent", "shepherdr coordinator", a herdr name) */
  name: string
  /** its herdr pane here (w7R:p2) */
  pane?: string
  /** the space's name as the screen shows it, when the sender works in one */
  space?: string
  /** the task it works in, when it is a task's agent */
  task?: string
}

/** a secret an agent asked for by name: the human types or pastes it in a masked box, for one of the levels offered;
 *  only its name ever shows, never its value */
export interface SecretAsk {
  id: string
  name: string
  /** why the agent needs it, in its words */
  why?: string
  /** where it may be kept, the agent's space first: a level's id (p:<machine>:<space>, m:<machine>, all) and its name */
  levels: { id: string; label: string }[]
  /** saved: where, by its level's name */
  saved?: string
}

/** what kind of step a tool call is, for its icon and its row */
export type StepKind = 'run' | 'read' | 'edit' | 'search' | 'web' | 'agent' | 'other'

/** What a tool call did, in plain words, from its tool and input (the agent's own short description where it gave one) */
export interface StepWords {
  /** once over: "Checked the task list", "Read app.ts", "Searched the code for “review”" */
  title: string
  /** while it runs: "Checking the task list" */
  doing: string
  /** what it is on, to group by: a file's name (read, edit), a search's words; may be empty */
  target: string
  /** the raw thing, one tap deeper: the command, a file's path, the pattern, the address */
  detail?: string
  /** an edit's lines added and removed */
  added?: number
  removed?: number
  /** a test run: its outcome ("41 passed") reads from its output once over */
  test?: boolean
}

/** One tool call of an agent's turn: what it did, on what */
export interface Step extends StepWords {
  id: string
  kind: StepKind
  /** the tool's own name: Bash, Read, exec_command */
  tool: string
  at: number
  /** when it ended; none while it runs */
  end?: number
  failed?: boolean
  /** a test run's outcome: "41 passed", "2 failed, 39 passed" */
  result?: string
  /** it started this background job (Job.id) */
  job?: string
  /** its raw output can be read (activityOf, what: 'output') */
  output?: boolean
}

/** A turn's steps grouped into rows that read at a glance: "Edited 2 files: app.ts, panel.tsx", "Ran tests: 41 passed" */
export interface StepRow {
  /** the same row whether it came with the turn or from its steps */
  key: string
  kind: StepKind
  text: string
  added?: number
  removed?: number
  /** how many of its steps failed */
  failed?: number
  /** its steps (Step.id), in order */
  steps: string[]
}

/** A turn's steps as the chat shows them: a few rows at a glance; all its steps come when it opens (activityOf, what:
 *  'turn') */
export interface TurnActivity {
  /** the turn's id, to ask for its steps */
  id: string
  at: number
  /** when it ended; none while it runs */
  end?: number
  /** the rows that say most, at most three, in the order they happened */
  rows: StepRow[]
  /** how many rows more it has */
  more?: number
  /** how many steps */
  steps: number
  /** the step it is on now (a live turn only) */
  now?: Step
  /** how many failed */
  failed?: number
}

/** Work an agent started in the background that still runs */
export interface Job {
  id: string
  kind: 'agent' | 'shell' | 'monitor' | 'headless'
  /** what it is: a subagent's description, a shell's command, a headless CLI's words */
  title: string
  at: number
  /** what it does now: its latest step, or its output's last line */
  now?: string
  /** its own steps (a subagent, a headless agent) or its output (a shell) can be read (activityOf, what: 'job') */
  more?: 'steps' | 'output'
}

/** what the screen asks of a chat's activity: a turn's steps, a step's raw output, a background job's steps or output */
export interface ActivityAsk {
  chat: string
  what: 'turn' | 'output' | 'job'
  id: string
}

export type ActivityAnswer = { steps: Step[]; more?: number } | { output: string; cut?: boolean } | { error: string }

/** A reply's quote of the message it answers */
export interface ReplyQuote {
  /** none when that message is no longer in the chat (only the quote is known) */
  id?: string
  who?: 'you' | 'agent' | 'peer'
  /** the sender another agent's message named, when the quote is of one */
  from?: string
  /** the start of its words, a file's name, or an artifact's title and version */
  text: string
  file?: boolean
  artifact?: boolean
}

/** One small update card Shepherdr posts in a project's coordinator chat. */
export interface UpdateCard {
  id: string
  /** a note beside the questions before it (the advisor's): it answers and closes none of them, so they still wait */
  aside?: true
  /** the task it is about; none on a mode card */
  task?: string
  /** the task's state when posted */
  status?: TaskStatus
  /** a mode card: the place's coordinator went on this mode (text: "on · works on its own"); an older one may say Manual */
  mode?: Mode
  /** a few words on one line ("is merged"); a task's summary is in the task, never on its card */
  text: string
  /** the task's pull request, linked from the card */
  pr?: { number: number; url: string }
  /** a machine health card: what crossed its limit (or came back under it); text says it in words */
  health?: { level: HealthLevel; machine: string }
  /** the project's base branch went red on GitHub ("main"); text says which checks failed */
  red?: string
  /** its agent started again (text: "Restarted on Codex (GPT-6-Sol, high)") */
  restart?: boolean
  /** a task that needs you: a copy of what it asks, answered here as in its own chat */
  ask?: CardAsk
}

/** what a needs-you card asks, from its task's chat: its question cards, or the agent's plain question */
export interface CardAsk {
  /** the task's chat, where the answer goes */
  chat: string
  /** its question cards, as asked; on screen each as it stands in the task's chat */
  questions?: Question[]
  /** a plain question with no choices: the agent's words, answered with a reply */
  reply?: { id: string; text: string }
  /** once answered: where (in this card, in the task's chat or its terminal) and the words, if known */
  answered?: { where: 'space' | 'task' | 'terminal'; text?: string; dismissed?: true }
  /** on screen: it still waits, so it takes an answer here */
  open?: boolean
  /** its plain question can go to the advisor (Settings → Agents → Advisor): the card offers Ask the advisor */
  advise?: boolean
}

/** One thing waiting on the human, from any agent: its own card, never a forwarded copy. The Needs you view lists these
 *  and every count counts these, so a number and its list always agree. */
export interface Need {
  /** the request's id in its chat; 'attention' when the agent waits with no card */
  id: string
  /** the agent's chat, where the answer goes */
  chat: string
  place: string
  /** the task it belongs to; none for a coordinator */
  task?: string
  /** when it began to wait (ms), for the list's oldest-first order */
  at: number
  /** the card it waits on (a choice, a plan, the CLI's own menu or a start's screen): drawn in its chat, where it is
   *  answered */
  question?: Question
  /** no card: what it waits with (a plain question, a failed start), for its row to say */
  text?: string
}

/** Done tasks newest first, at the end; the rest keep their order (a stable sort) */
/** a machine's name as the human reads it ("Mac mini"), from its key, a place's machine ("Mac") */
export const machineName = (machines: Machine[] | undefined, machine?: string) => machines?.find((m) => m.machine === machine)?.name ?? machine ?? ''

export const doneNewestFirst = <T extends Pick<Task, 'status' | 'doneAt'>>(ts: T[]): T[] => [
  ...ts.filter((t) => t.status !== 'done'),
  ...ts.filter((t) => t.status === 'done').sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0)),
]

/** a mode's name: "Autopilot" */
export const modeName = (mode: Mode) => MODES.find(([m]) => m === mode)?.[1] ?? mode

/** a mode card, Autopilot switched on or off: "Autopilot on · works on its own", "Autopilot off · does what you ask" */
export function modeCard(id: string, mode: Mode): UpdateCard {
  const what = MODES.find(([m]) => m === mode)?.[2] ?? ''
  return { id, mode: 'autopilot', text: `${mode === 'autopilot' ? 'on' : 'off'} · ${what.toLowerCase()}` }
}

/** an update card as a message in the chat: its words are what a reaction or a reply quotes */
export const cardMessage = (card: UpdateCard, at?: number): Message => ({
  id: card.id,
  who: 'agent',
  at,
  text: `${card.task ?? (card.mode ? modeName(card.mode) : (card.health?.machine ?? card.red ?? ''))} ${card.text}`,
  card,
})

export interface Chat {
  key: string
  /** the agent's and yours, and Shepherdr's update cards among them */
  messages: Message[]
  /** when a message that answers a card before it reached the agent: the human's words, hidden notes on a page
   *  included, another agent's relay, or an answer sent from the app. Hidden notes and Shepherdr's own lines are not
   *  rows in `messages`, so `openCards` reads these times from the raw log to close cards by the one rule too. */
  closedAt?: number[]
  /** herdr says the agent works: the CLI takes what you send at its next step */
  working?: boolean
  /** the ids the screen gave what it sent that the CLI still holds in its own queue (it takes one at its next step, or
   *  now with Send now): Claude Code's offer, so another CLI gives none */
  queued?: string[]
  /** it works, but no message you will see is on its way: its turn is over and only background work runs (a subagent,
   *  a shell), or in a turn it started itself (news, background work waking it) no reply has shown yet; no dots then */
  background?: boolean
  /** what a screen sent (by its Message.cid) that waited for the agent and then couldn't go in, and why */
  failed?: { cid: string; error: string }[]
  /** the agent runs but its log can't be read: one calm line, so an empty chat is not mistaken for a lost message */
  unreadable?: string
  /** finished agent: writing resumes it */
  finished?: boolean
  /** the turn that runs now: how far it got and its step on now, drawn as one quiet line at the end of the chat */
  live?: TurnActivity
  /** what it started in the background that still runs: subagents, shells, headless agents */
  jobs?: Job[]
  cli: string
  /** what this CLI lets the + menu change; only what it supports is listed */
  controls?: ChatControls
  /** Recorded launch values, never inferred from Settings. Missing values are CLI defaults, not observed telemetry. */
  agent?: { kind: string; model?: string; modelLabel?: string; effort?: string; runtime?: AgentRuntime }
  /** Settings for its role now say something else than what its agent runs on: a calm hint offers a restart */
  restart?: RestartHint
}

/** One message whose fields moved since the last chat push (PERFC-03): the id to find it by and the fields to set.
 *  A field that went away is never sent as a patch: the server sends the whole chat instead, so a null never has to
 *  mean "delete" on the wire. */
export interface ChatChange {
  id: string
  patch: Partial<Message>
}

/** What moved in a chat since the last push (PERFC-03). Sent between a screen's first full chat (a watch or a
 *  reconnect) and the next one: `chat` carries the current non-message state with an empty messages array, and
 *  `added`/`changed` carry only the message rows that moved. `through` is a per-chat sequence that advances on every
 *  built chat, so a screen can tell a fresh update from one it already applied. */
export interface ChatDelta {
  added: Message[]
  changed: ChatChange[]
  through: number
}

/** "Runs on {on} · Settings now say {want}", by the first that differs: the CLI, the model or the effort */
export interface RestartHint {
  on: string
  want: string
}

/** whether one more agent fits on a model now, for the chat the restart sheet is for (its space's limits, its own run not
 *  counted), under Settings → Models → Limits & usage (server/live/rooms.ts) */
export interface RestartRoom {
  /** room: it can start now; full: an entry is at its limit (it waits for a free slot); blocked: an entry is 0, nothing
   *  starts on it; out: its provider is out now */
  state: 'room' | 'full' | 'blocked' | 'out'
  /** a few words for its row in a list: "1 of 2", "2 running", "Full 2 of 2", "Blocked", "Out until 17:00", with a quota
   *  window past its warning share ("5 h 92%"); empty when there is nothing to say (no limit, nothing runs) */
  short: string
  /** a quota window of its provider is at or past its warning share (quota.alertAt) */
  warn?: boolean
  /** the line under the pickers: what holds it or how much room it has, and what runs on it; empty when no limit applies
   *  and its provider has no quota read (its row says what runs) */
  words: string
  /** its provider's quota, each window's share used ("5 h 48% · Week 34%", "(estimate)" after an estimate's) */
  quota?: string
  /** the sheet's Unblock, where this model can be unblocked here: the caps entry at 0 that holds it, and the level it is set
   *  at (a blocked model only; an entry at the machine or at the sheet's space is one a save there lifts) */
  unblock?: UnblockInfo
  /** the caps the sheet's Unblock writes with (the summary's own text of models.maxAtOnce at each level) */
  caps?: { all: string; machine: string; place: string; spaces: SummarySpaceText[] }
}

/** a CLI the restart sheet offers; models and efforts where Shepherdr passes them (none: it runs on its own) */
export interface RestartCli {
  kind: string
  name: string
  /** its own default model's room (what Default starts on) */
  room?: RestartRoom
  models?: { id: string; label: string; efforts: string[]; defaultEffort?: string; room?: RestartRoom }[]
  /** the levels its own default model takes */
  efforts?: string[]
  defaultModel?: string
  defaultEffort?: string
  /** the human's pinned models here, by id, in the order they were pinned: they lead the list */
  pinned?: string[]
  /** the ones picked last here, by id, newest first: they come next */
  recent?: string[]
}

/** what the restart sheet shows: what its agent runs on now and what Settings say for its role (what it restarts with
 *  unless changed), each a CLI kind with a model id and level (none: the CLI's own) */
/** CLI-reported state, kept separate from the selected next-launch policy. */
export interface AgentRuntime {
  model?: string
  modelLabel?: string
  effort?: string
  effortUnsupported?: boolean
  source: 'session' | 'hook'
  at: number
}

export interface RestartInfo {
  role: 'task' | 'coordinator'
  /** its space, whose Settings a save changes */
  space?: string
  on: { kind: string; model?: string; effort?: string }
  /** False if no launch record exists; on is then only a proposed starting configuration. */
  onKnown?: boolean
  onWords: string
  want: { kind: string; model?: string; effort?: string }
  /** a task that waits to start (queued, To do, scheduled): the worker its go starts it on — Start with…'s pick, else what
   *  its agent waits on in its worktree, else its own or Settings' — what Start now with… and Start with… open on */
  starts?: { kind: string; model?: string; effort?: string }
  clis: RestartCli[]
  /** its agent is mid-turn: a restart interrupts it first */
  working: boolean
  /** its CLI has a mid-session switch, and its agent is idle: a same-CLI model/effort change goes in without a restart */
  live?: boolean
}

export interface ChatControls {
  /** the models its CLI offers, by name (Opus 5.5) */
  models: string[]
  model: number
  /** the effort levels the model it is on takes, as the CLI names them (low, xhigh) */
  efforts: string[]
  effort: number
}

export interface SettingRow {
  label: string
  key: string
  value: string
  /** one of a role's backups, in turn (n: 1 is Backup 1): the screen shows the 2nd to the 10th once their CLI (cli: its
   *  row) is on, and adds the next one with `add`, the words of its button */
  chain?: { of: string; n: number; cli?: true; add?: string }
  /** free text instead of a pick list */
  text?: boolean
  /** private instruction text, saved explicitly without a repository file */
  multiline?: boolean
  /** a trigger's time rule or event rules (Autopilot's heartbeat): shown in words, never as written */
  trigger?: TriggerRow
  /** a whole file's words (a coordinator's HEARTBEAT.md), in a box as wide as the page */
  doc?: boolean
  /** read-only row (plugins, machines) */
  fixed?: boolean
  /** a line under the row's label (a plugin of yours replaces the built-in one) */
  hint?: string
  /** a refusal or a fault shown under the row */
  warn?: string
  /** pick list values */
  options?: string[]
  /** the values in their own order (a model list: Default, then the ones pinned or picked first), not what is set first */
  ordered?: boolean
  /** each value's id, which a search finds it by where the value is its model's name (a model list) */
  ids?: Record<string, string>
  /** a number from min to max (step: what it goes up by, 1 when none), with its unit (plural, and one: singular);
   *  off: it may be left empty for off, zero: 0 is off. limit: a limit, with three choices (no cap = off, blocked = 0 starts
   *  none, Limit: a number from 1 to max) */
  num?: { min: number; max: number; step?: number; unit?: string; one?: string; off?: boolean; zero?: boolean; limit?: boolean }
  /** the small heading it sits under (Tasks, Coordinators) */
  group?: string
  /** the sub-block of its group it sits in (Backups): drawn indented under its own small heading, the rows after it
   *  back at the group's level */
  sub?: string
  /** not set at this level: where its value comes from (All machines, a machine's name) */
  from?: string
  /** set at this level: the value a reset goes back to, and where that comes from (Default at All machines) */
  inherits?: { value: string; from: string }
  /** the exact line it adds to every new brief's Settings block, as it is set now (What agents are told) */
  line?: string
}

/** a trigger setting as Settings shows it: in plain words, its next runs (a time rule's), and a few ready-made values
 *  to pick; anything else the coordinator writes from the human's words */
export interface TriggerRow {
  words: string
  next: string[]
  presets: { label: string; value: string }[]
}

export interface SettingSection {
  name: string
  rows: SettingRow[]
  /** one line on what the section is for, above its rows */
  about?: string
  /** text shown under the rows as it is (the lines every new brief ends with) */
  note?: string
  /** the note's heading ("Every new brief ends with" when none) */
  noteTitle?: string
  /** the machine whose level it is (a machine's or one of its projects'); none: All machines */
  machine?: string
  /** the level its defaults are set at, as a place id: all (All machines), m:<machine> or p:<machine>:<project> */
  level?: string
  /** one for all machines and projects (alerts, voice): shown once, whatever level is picked */
  global?: boolean
  /** only words in agents' prompts (What agents are told), not how Shepherdr runs */
  told?: boolean
  /** the secrets kept at its level, by name (Secrets): added, replaced and removed in masked boxes */
  secrets?: { name: string; at: number }[]
}

/** Settings → Models: every level's model settings in one table (models-matrix.ts). A slot is one agent of a role: its
 *  primary, or one of its backups (n: 0 is the primary, 1 is Backup 1), with the three keys that set its CLI, model and
 *  effort */
export type MatrixRole = 'task' | 'coordinator' | 'reviewer' | 'advisor'
/** a chain the table's editors work on: a role's own (the four above), or a priority level's chain for a role (`task.high`,
 *  `reviewer.critical`: Settings → Models → Priority, read as its own matrix, `models-matrix` with `priority`) */
export type ChainRole = MatrixRole | LevelChainRole
export interface MatrixSlot {
  id: string
  role: ChainRole
  /** the role's group heading: Tasks, Coordinators, Reviewer, Advisor (a level's chain: Tasks · High) */
  title: string
  /** Primary, Backup 1 … Backup 10 */
  name: string
  n: number
  cli: string
  model: string
  effort: string
  /** the CLI choices the slot offers, as its Settings row does (off first for a backup) */
  clis: string[]
}
/** a key's value as its row reads it, and where that comes from: this row's own level (set), a level above it, or
 *  Shepherdr's default. A model shows its label, a CLI its name; follows: the key a backup's model or effort reads
 *  while it is at default (the tasks' backup's) */
export interface MatrixValue {
  value: string
  from: 'all' | 'machine' | 'space' | 'default'
  set: boolean
  follows?: string
}
/** one slot in one row: what it runs on in words ("pi · opencode-go/deepseek-v4.1-flash · high", "off"), whether any of
 *  its three keys is set in this row, and where its CLI comes from */
export interface MatrixCell {
  words: string
  set: boolean
  from: MatrixValue['from']
}
/** one step of a role's chain as a row reads it: the agent, the model and the effort it starts on, in words ('' where it takes
 *  the CLI's own default), which of the three this row sets itself, and why it cannot start now when it cannot */
export interface MatrixStep {
  /** its slot's id (task.0, task.1…) */
  slot: string
  cli: string
  model: string
  effort: string
  /** the model key it runs on (keyOf: claude/claude-opus-5-5, pi.spark/qwen…): what a cap entry, and its Unblock, names */
  key: string
  set: { cli: boolean; model: boolean; effort: boolean }
  /** not on its CLI's list of available models, blocked (0 allowed in the caps), its provider is out (until when, if known), or
   *  its provider's usage is at or past the row's quota switch point (its window and share, when it refills; an estimate is
   *  said so) */
  mark?: {
    why: 'unavailable' | 'blocked' | 'out' | 'quota'
    until?: string
    share?: number
    window?: string
    at?: number
    estimate?: true
    /** blocked: what blocks the step, and where it is set: its Unblock (the control the mark becomes) */
    blocked?: UnblockInfo
  }
}
/** a step, a cap row or a held task the screen can unblock: what blocks it (in words, with the level it is set at), the entry
 *  that does, the model key the marks are about (its own entry lifts the block), and where a write goes */
export interface UnblockInfo {
  /** the entry that blocks it, and the level it is set at, in words: "pi.spark = 0, set at this machine" */
  blocked: string
  /** the model or provider key the entry is about: its own entry at that level is what Unblock writes */
  key: string
  /** the level the blocking entry is set at: the one its Unblock writes */
  scope: 'all' | 'machine' | 'space'
  /** the space's key when that level is a space's */
  space?: string
  /** the entry that blocks it names a broader key (its CLI's or its provider's) than this one: Unblock gives this one its
   *  own entry, which the engine reads over the broader 0 */
  broader?: true
}
/** a role's chain at a row: its steps that are on, Primary first (a backup that is off is not one), where the keys the row
 *  does not set come from, and whether the chain the row sets is the very one it would read from the level above */
export interface MatrixChain {
  steps: MatrixStep[]
  from: MatrixValue['from']
  same?: true
  /** a priority level's chain that sets none: its agent is Same as Normal there, so it has no steps and its tasks run on Normal's
   *  chain, backups included (only in the priority matrix) */
  normal?: true
}
export interface MatrixRow {
  /** the level's place id: all, m:<machine>, p:<machine>:<space> (the setting action's place) */
  id: string
  name: string
  kind: 'all' | 'machine' | 'space'
  /** every key the row reads (the slots' three keys, and the plain columns') */
  values: Record<string, MatrixValue>
  cells: Record<string, MatrixCell>
  /** each role's chain as this row reads it (the priority matrix's rows: each level's chain of a role, by `task.high`…) */
  chains: Record<MatrixRole, MatrixChain> & Partial<Record<LevelChainRole, MatrixChain>>
}
/** what one CLI takes: its models in the order the picks put them first, with the efforts each model takes */
export interface MatrixCatalog {
  /** false where the CLI can't list its models: any id goes */
  known: boolean
  /** its list of available models is none: it offers no model, so the editors do not offer it for a new choice (the one a slot
   *  names already stays) */
  none?: true
  models: { label: string; id: string; efforts: string[] }[]
  /** the levels its own default model takes */
  efforts: string[]
}
/** what a chain write does to one role's chain at one level, in one save: move an entry, insert a new one above a position
 *  (on a CLI), take one out and compact the chain (the later ones move up, no gap), or give the whole chain back to what the
 *  level above gives */
export type ChainOp = { op: 'move'; from: number; to: number } | { op: 'insert'; at: number; cli: string } | { op: 'remove'; at: number } | { op: 'reset' }

/** "Make this the default" for a role's chain (model-chains.ts): the chain is written at Everywhere, and the own chain of the
 *  levels chosen is removed, so they read it; a level asked to keep what it runs now has that chain written as its own where
 *  the default would change it. The preview names who follows, who keeps its own chain, who already followed Everywhere and
 *  so reads the new chain too, and, for every level, what it runs now and where its chain comes from afterwards */
export interface ChainDefaultPlan {
  role: ChainRole
  /** the role in words (Tasks) and the level the chain comes from */
  title: string
  from: string
  /** the chain, step by step in words */
  chain: string[]
  /** levels whose own chain is removed, so they read Everywhere's (or, under a machine that keeps its own, the machine's) */
  follow: { id: string; name: string }[]
  /** levels that set a chain of their own and keep it, and read the same chain as before */
  keep: { id: string; name: string }[]
  /** levels whose chain changes because it reads Everywhere's: they set none of it, or keep some keys of their own (`own`) */
  change: { id: string; name: string; own?: true }[]
  /** every level that sets a chain of its own for the role (this machine, each space, the source level too), in the table's
   *  order, with the chain it runs now and whether this plan removes it: the dialog's checkboxes */
  own: { id: string; name: string; chain: string[]; reset: boolean }[]
  /** every level but Everywhere, in the table's order, with the chain it runs now and whether it sets keys of its own for the
   *  role (`own`): the dialog's checkboxes, one per level */
  levels: { id: string; name: string; chain: string[]; own?: true }[]
  /** levels asked to keep what they run now whose chain the write would have changed: the chain each runs now is written as
   *  its own, in the same write */
  pinned: { id: string; name: string }[]
  /** every level but Everywhere, once the plan is written: the chain it runs and where its keys come from (its own, this
   *  machine's under a space, or Everywhere's) */
  reads: { id: string; name: string; from: 'own' | 'machine' | 'everywhere'; chain: string[] }[]
  /** every key the plan writes that changes what a level reads, at the place it is written (for the question about the waiting
   *  tasks): Everywhere's and the reset levels', not a kept level's, whose chain stays what it was */
  writes: { key: string; place: string }[]
}
/** a model some slot names, as "Replace a model…" offers it to be replaced: the agent and the model as Settings takes them
 *  (the model is `default` for the CLI's own), in words, and how many slots set it themselves */
export interface ModelReplaceNamed {
  agent: string
  model: string
  label: string
  slots: number
}
/** one slot "Replace a model…" changes: its level, role and position, and what it was and becomes in words */
export interface ModelReplaceSlot {
  place: string
  level: string
  role: ChainRole
  title: string
  position: string
  was: string
  becomes: string
}
export interface ModelReplacePlan {
  slots: ModelReplaceSlot[]
  /** every key the plan writes, at the place it is written (for the question about the waiting tasks) */
  writes: { key: string; place: string }[]
}
export interface ChainDefaultResult {
  ok: boolean
  error?: string
  plan?: ChainDefaultPlan
}
export interface ModelReplaceResult {
  ok: boolean
  error?: string
  /** the models slots set themselves, to pick the one to replace from */
  named: ModelReplaceNamed[]
  plan?: ModelReplacePlan
}
export interface ModelsMatrix {
  machine: { id: string; name: string }
  slots: MatrixSlot[]
  /** the plain keys after the roles: a key of its own, its title, and what it takes (a choice or a number); `aside`: not a
   *  column of the table, drawn under it */
  plain: { key: string; title: string; options?: string[]; num?: SettingRow['num']; aside?: true }[]
  rows: MatrixRow[]
  /** by the CLI's name (Codex, Claude Code, pi): what each one takes */
  catalog: Record<string, MatrixCatalog>
  /** the priority table only: what models.minPriority can keep for a priority, each as its pattern and its words (a CLI, a model
   *  key, a provider) */
  keepable?: { pattern: string; words: string }[]
  /** models.maxAtOnce as each level holds it, for an Unblock on a chain step: the entry it writes goes where the block is
   *  set. The same as the summary's caps */
  caps: { all: string; machine: string; place: string; spaces: SummarySpaceText[] }
}

/** where a change of a task's priority would move its agent, once it has started (the Priority… dialog): the target as its row
 *  says it, whether another CLI takes over, what moving it at once costs, and what it waits for otherwise */
export interface PriorityMove {
  /** the priority's primary the agent moves to, as a row says a harness: "Claude Code (Opus 5.5, high)" */
  to: string
  /** another CLI takes over with a fresh session (the brief, the commits and the recent chat); the same CLI resumes its session */
  cross: boolean
  /** what moving it now costs, one clause each: the turn it cuts, the background work it stops, the session it starts */
  cost: string[]
  /** why moving it now is refused, in the command's words (its target is full, blocked or not installed): nothing is changed then */
  refused?: string
  /** where it waits otherwise, in the row's words: "once it is idle: its turn is running" */
  waits: string
}
/** what the Priority… dialog of a task reads (priority-info): its priority, the log of its changes (newest last), and for each
 *  level that would move a started agent where it goes. A level whose move waits already is there for the task's own level too */
export interface PriorityInfo {
  level: PriorityLevel
  log: PriorityChange[]
  moves: Partial<Record<RaisedLevel, PriorityMove>>
  /** a move that waits now, in the words its row says it */
  waiting?: string
}

/** one window of a provider's quota, as a read of its own gives it (4b): used as a share or a count, against a cap, and
 *  when it refills. A window refilled since its read says nothing of now */
export interface QuotaWindow {
  name: string
  usedPct?: number
  used?: number
  cap?: number
  resetAt?: number
  /** what is left of a count that has no cap (Command Code's credits) */
  left?: number
  /** an estimate's usage in the window: pi's cost estimate, when its logs gave one */
  cost?: number
  /** an estimate's learned limit: what the window held when the provider ran out, the latest few, newest first */
  learned?: { at: number; tokens: number; cost?: number }[]
}
/** a provider's quota figure: its windows, where the read came from and when, and whether the numbers are an estimate */
export interface QuotaFigure {
  windows: QuotaWindow[]
  source: string
  at: number
  estimate?: boolean
}

/** a provider's quota read as the summary shows it (quotas.ts): its switch, why nothing is read (a hint: a key to add,
 *  bubblewrap to install), and how its last try went (the figure stays the last good one) */
export interface QuotaRead {
  on: boolean
  hint?: string
  failed?: string
  /** when it was last tried (ms) */
  tried?: number
}

/** what a chat, a task or a space used since counting began for it, kept until 35 days after its last call: tokens,
 *  calls and pi's cost estimate when its logs gave one (an estimate, never a bill) */
export interface UsageTotals {
  tokens: number
  calls: number
  cost?: number
}

/** Settings → Models → Summary (models-summary.ts): where the work runs, per provider and per model. Usage is read from
 *  the logs of Shepherdr's agents on this machine (usage-ledger.ts); the rest is the table's configured values and what
 *  runs and waits now */
export interface SummaryUsage {
  tokens: number
  calls: number
  /** pi's own cost estimate, in dollars, when its logs gave one: an estimate, never a bill */
  cost?: number
}

/** one space's rolling usage in the Summary: the chats of its tasks, reviewers and coordinator added up */
export interface SummarySpaceUsage extends UsageTotals {
  key: string
  name: string
}
export interface SummaryWindows<T> {
  h5: T
  h24: T
  d7: T
}
/** the role slots that point at a provider or model: primaries and backups, by role and by space (its name, ~ for home) */
export interface SummaryConfigured {
  primary: number
  backup: number
  roles: Partial<Record<MatrixRole, number>>
  spaces: Record<string, number>
}
/** what runs and waits on it now: live agents by role, and the waiting tasks that start on it or are reviewed by it */
export interface SummaryNow {
  agents: number
  working: number
  roles: Partial<Record<'task' | 'coordinator' | 'reviewer', number>>
  starts: number
  reviews: number
}
export interface SummaryRunOuts {
  count7d: number
  last?: { at: number; reason: string; reset?: string; resetAt?: number; chat: string; role: string; model: string }
  /** out right now: until its known reset, or until its return watch says the primary is back, or until a call goes through */
  out: boolean
  until?: number
}
/** the most agents at once on this machine for a row (models.maxAtOnce): what counts toward it now, the entry that caps
 *  the row itself (its own, set at the machine or Everywhere), the provider's entry that also holds a model (via), and
 *  how many tasks wait for the entry now */
export interface SummaryAtOnce {
  now: number
  own?: { pattern: string; max: number; from: 'all' | 'machine' }
  via?: { pattern: string; max: number; from: 'all' | 'machine' }
  /** the row is blocked (own or via at 0): the entry that does it and where it is set, for its Unblock */
  block?: UnblockInfo
  held: number
  /** the sub-limits the spaces set for this row (their own entry for it, inside the machine's total), with what each runs */
  spaces?: SummarySpaceCap[]
}
/** one space's sub-limit on a row: its key and name, its most at once, and how many of its runs count under it now */
export interface SummarySpaceCap {
  key: string
  name: string
  max: number
  now: number
  /** it is blocked (its own sub-limit at 0): the entry that does it and where it is set, for its Unblock */
  block?: UnblockInfo
}
/** one space's own models.maxAtOnce text (its key, name and place id, '' where it sets none): the cell editor's writes */
export interface SummarySpaceText {
  key: string
  name: string
  place: string
  text: string
}
/** one row of the summary: a provider, or one of its models */
export interface SummaryRow {
  configured: SummaryConfigured
  now: SummaryNow
  usage: SummaryWindows<SummaryUsage>
  runOuts: SummaryRunOuts
  atOnce: SummaryAtOnce
}
export interface SummaryModel extends SummaryRow {
  /** the model key (provider/model) and the model's name in words */
  key: string
  label: string
  /** the model is not on its CLI's list of available models (the list is set and does not offer it: it leaves the model out, or the
   *  model is outside what the list picks among), though a cap, a slot, a run or usage still names it */
  unavailable?: true
}
export interface SummaryProvider extends SummaryRow {
  provider: string
  /** the provider in words (Claude Code, Codex, Anthropic API, OpenCode Go, or its own name) */
  name: string
  /** one of this machine's own models (spark, radeon, avell, dell): no quota, shared */
  local: boolean
  /** the CLI the provider's models run in (claude, codex, pi, opencode, agy), and its name in words: the screens group by it */
  harness: string
  harnessName: string
  /** nothing uses it yet: no slot, agent, run, run-out in the week, or cap. Such a provider is listed under Other providers,
   *  with the models its CLI offers and no numbers */
  idle: boolean
  /** how many of its models its CLI's list of available models offers (the others it names are left out of it): a provider none
   *  of whose models is on the list, and none of the ones it lists in use, is not drawn among the rows (shared/off-list.ts) */
  offered: number
  /** its CLI offers no model at all (its `<cli>.models` is none): none of the provider is drawn among the rows, and what a cap,
   *  usage or a slot still says of it is behind its CLI's closed line (shared/off-list.ts) */
  noModels?: true
  /** its share of all tokens in the last 24 h and in the last 7 d (none when nothing was used) */
  share: { h24?: number; d7?: number }
  quota?: QuotaFigure
  /** the provider's quota read as quotas.ts has it (none for a provider with no read of its own) */
  quotaRead?: QuotaRead
  models: SummaryModel[]
}
/** a rule-based warning about the settings or the providers, with its fix in words; go opens the cell that changes it
 *  (a row's place and a slot's id, as the table names them) */
export interface SummaryWarning {
  id: string
  level: 'risk' | 'note'
  words: string
  fix?: string
  go?: { row: string; slot: string }
  /** a role that can never start because a 0 in the caps blocks every model it may use: the entry that does it, where it is
   *  set, and the caps texts Unblock writes with — where one entry does it for all of them */
  unblock?: UnblockInfo & { caps: UnblockCaps }
}
export interface ModelsSummary {
  at: number
  /** when the logs were read once from their start (the backfill); none while it runs */
  backfilled?: number
  providers: SummaryProvider[]
  /** one line per space of this machine's table, in the table's order: what its tasks, reviewers and coordinator used */
  spaces: SummarySpaceUsage[]
  warnings: SummaryWarning[]
  /** the tasks held for room now: the number on the Queue tab */
  held: number
  /** models.maxAtOnce as each level holds it (its text, '' for none), and the machine's place id a write goes to: the
   *  cap editors write the entries at the level they pick */
  caps: { all: string; machine: string; place: string; spaces: SummarySpaceText[] }
}

/** Settings → Models → Available models (models-available.ts): per CLI, every model its list of available models covers,
 *  and whether each one is available now */
export interface AvailableModel {
  id: string
  label: string
  /** the part of the id before its first slash (pi's and OpenCode's providers); none where ids carry no provider */
  provider?: string
  available: boolean
  /** where the model is still named, in words: its slots ("Tasks · Primary (lyvora-app)"), a cap, agents running on it now */
  used: string[]
  /** a 0 in the caps blocks this model here: the entry that does it and where it is set, for its Unblock (and the caps texts
   *  the write needs, as the summary has them) */
  block?: UnblockInfo & { caps: UnblockCaps }
}
export interface AvailableCli {
  /** the CLI's kind (claude, codex, pi, opencode, agy), its name in words and the setting that holds its list */
  kind: string
  name: string
  key: string
  /** the list as this machine reads it ('all', 'none', or glob patterns) and where it is set */
  text: string
  from: 'machine' | 'all' | 'default'
  models: AvailableModel[]
  /** the patterns keep none of the models, so every one is offered */
  unmatched: boolean
  /** the list is none: the CLI offers no model, its own default included, so no new agent starts on it */
  none?: true
  /** what names the CLI now, in words: its slots by role, entry and space (an entry that names a model of it or its own default)
   *  and the agents running on it. For a CLI that offers no model it is what still points at it; nothing when nothing does */
  pointing: string[]
  /** the CLI's extra accounts that follow its list (Claude Code's), by name */
  accounts?: string[]
}
/** what "Move blocked models here" would do: the `=0` entries of models.maxAtOnce at this machine or Everywhere that name a
 *  model one CLI lists (the model becomes unavailable in that CLI's list) or no CLI lists any more, and the entries it
 *  leaves alone. Nothing runs by itself: the screen asks first, then the models-move-blocked action applies it */
export interface AvailableMove {
  /** per CLI the move changes: the models that become unavailable, the entries that name its models, and the list it writes */
  clis: { kind: string; name: string; key: string; models: { id: string; label: string }[]; entries: number; text: string }[]
  /** every entry the move takes out: its pattern, the level it is at, and the CLI and model it names (none: no CLI lists it);
   *  `whole`: a CLI's own entry (`codex=0`), which blocks the CLI whole and moves as that CLI's list set to none */
  entries: { pattern: string; level: 'all' | 'machine'; kind?: string; label?: string; whole?: true }[]
  /** a CLI with an entry of its own at 0, or every model at 0, that the move leaves as it is: its list would become none (the move
   *  writes that for any other CLI, `clis` says so), and Claude Code's extra accounts follow its list, so none would block them
   *  too. `accounts`: their names */
  skipped: { kind: string; name: string; accounts: string[] }[]
  /** `=0` entries left alone: a provider's, an account's, a model of a CLI whose list is not read yet, a CLI's older model */
  untouched: number
  /** this machine's own caps would be left empty, so Everywhere's apply here from then on: those that still stand there
   *  (pattern=number); none when this machine keeps a cap of its own, or Everywhere has none */
  fallback?: string[]
}
/** models.maxAtOnce as each level holds its text, where this machine's write goes, and each space's own: what an Unblock in a
 *  screen writes with (the summary's caps). Declared here so a screen reads it without the whole summary */
export interface UnblockCaps {
  all: string
  machine: string
  place: string
  spaces: SummarySpaceText[]
}
export interface ModelsAvailable {
  /** this machine's place id: where a write of a list goes */
  place: string
  clis: AvailableCli[]
  move: AvailableMove
}

/** the periods Settings → Models → Limits & usage sums a row's requests, tokens and cost over: a preset (today, yesterday, the
 *  last 7 days, all the ledger keeps), one local day, or a range of local days. Days are the machine's own (Settings →
 *  time.zone), and a day the ledger no longer reaches is not offered */
export type UsagePeriodKind = 'today' | 'yesterday' | 'd7' | 'd35' | 'all' | 'day' | 'range'
export interface UsagePeriod {
  kind: UsagePeriodKind
  /** the local day (YYYY-MM-DD) of a `day` and of a `range`'s start */
  from?: string
  /** the local day a `range` ends on (a `day` ends on `from`) */
  to?: string
}
/** what a period works out to on this machine's clock: its bounds (whole hours count whole, so they are the hours they fall in),
 *  and the days a screen may pick from (the oldest inside the ledger's window, and today) */
export interface UsageWindow {
  from: number
  to: number
  first: string
  last: string
}

/** what a row's requests, tokens and cost cover on the Limits & usage tab: the period the screen picked, the words its column's
 *  header names it by, and the days the screen may pick from (the oldest the ledger still keeps to today) */
export interface SummaryRange {
  period: UsagePeriod
  /** the period in words: "Today", "Last 7 days", "Thu 3 Dec – Fri 4 Dec" */
  words: string
  /** the local days a picker offers: the oldest one the ledger's window reaches, and today */
  first: string
  last: string
  /** the period's bounds as the ledger sums them (whole hours count whole) */
  from: number
  to: number
}

/** Settings → Models → Limits & usage (limits-view.ts): every limit this machine holds, at each level it is set, with the numbers now. A
 *  cell is one setting in one row (Everywhere, this machine, or a space): its control as Settings draws it (`row`, with
 *  the value its level reads), where that value comes from, and the live number beside it. Its writes are the setting
 *  action at `place` */
export interface LimitCell {
  key: string
  /** the place its write goes to: all (Everywhere), m:<host> (this machine), p:<host>:<space> (a space) */
  place: string
  /** the control: its label and kind as Settings has them, the value its level reads */
  row: SettingRow
  from: MatrixValue['from']
  /** set at this level itself (strong), else inherited (faint, with where from) */
  set: boolean
  /** the live numbers beside the value, in words ("7 of 9 working", "load 0.4× cores now") */
  now?: string
}
export interface LimitColumn {
  key: string
  title: string
  hint?: string
}
/** one level's row of a limits table: Everywhere, this machine, or a space, with a cell per column */
export interface LimitRow {
  id: string
  name: string
  kind: 'all' | 'machine' | 'space'
  cells: Record<string, LimitCell>
}
export interface LimitTable {
  columns: LimitColumn[]
  rows: LimitRow[]
}
/** one space's sub-limit under a model or provider column: its own entry, and how many of its runs count under it now */
export interface LimitSpaceCap {
  max: number
  now: number
  /** it is at 0 (blocked for its space): the entry that does it and where it is set, for its Unblock */
  block?: UnblockInfo
}
/** a space's row of the Spaces table: its key (the settings' name for it), its tasks working and held now, and its
 *  sub-limits by column (the patterns the columns name) */
export interface LimitSpaceRow extends LimitRow {
  key: string
  /** the machine's home space: no repo, so no tasks of its own, and no place in the queue to move */
  home?: boolean
  working: number
  held: number
  caps: Record<string, LimitSpaceCap>
}
/** the Spaces table: its columns (Priority, Max tasks, Merge train), the rows in queue order, and then one column per
 *  pattern a models.maxAtOnce entry names */
export interface LimitSpaces extends LimitTable {
  rows: LimitSpaceRow[]
  patterns: string[]
  /** the machine's total that covers each pattern (its own entry, or its provider's), when one is set: what a space's
   *  sub-limit sits inside */
  totals: Record<string, { pattern: string; max: number }>
}
/** what runs now by role on a provider or a model (the runs that count toward models.maxAtOnce), and the ids of the tasks
 *  among them, in order (none while no task runs there) */
export interface LimitByRole {
  byRole: Partial<Record<MatrixRole, number>>
  tasks?: string[]
}
/** a provider of the Providers table: the summary's row (quota, run-outs, its cap), with what runs by role and its models */
export interface LimitProvider extends Omit<SummaryProvider, 'models'>, LimitByRole {
  models: (SummaryModel & LimitByRole & { used: SummaryUsage })[]
  /** what its rows made in the period the page picked (requests, tokens and pi's cost estimate): the provider's row is its
   *  models added up (limits-view.ts sums them from the same hourly ledger the Summary reads) */
  used: SummaryUsage
  /** the quota switch on its usage bars: the switch points to mark (this machine's, and each space's own that differs), and
   *  where a window is at one, what the level does now (`New starts go to backups until Thu 5:29 AM · 5 h window at 86%`) */
  switch?: LimitSwitch
}
/** a provider's quota switch as the Limits & usage tab draws it */
export interface LimitSwitch {
  /** a share to mark on each window's bar: this machine's switch point first, then the spaces' that set their own, with where */
  marks: { at: number; where: string }[]
  /** one line per level that holds new starts off the provider now, this machine's first, a space's with its name in front */
  words: string[]
}
/** a task that waits now, by its id and space (its key, shown as its name), and its line as its row says it */
export interface WaitingTask {
  id: string
  space: string
  words: string
  /** its priority when it is not normal: the Queue tab marks the row */
  level?: RaisedLevel
  /** the task's place in the line held tasks start in (the engine's own order, 0 based): the screen numbers them */
  order?: number
  /** a queued task whose wait chain ends at a task you can act on: that task's id and what it waits for */
  need?: { id: string; words: string }
}
/** one group of the Waiting now list: what holds the tasks in it, its limit now, and the tasks */
export interface WaitingGroup {
  id: string
  title: string
  limit?: string
  tasks: WaitingTask[]
  /** the group is blocked (every model the tasks may use is 0 allowed): the entry that blocks them, where it is set, and the
   *  caps texts Unblock writes with — shown when every one of the group's tasks is held by the same kind of entry */
  unblock?: UnblockInfo & { caps: ModelsSummary['caps'] }
}
/** one task in the whole queue (queued, scheduled, To do or waiting to merge): its id, space and line, and — when its
 *  wait chain ends at a task you can act on — that task's id and what it waits for ("waits for your reply") */
export interface QueueTask {
  id: string
  space: string
  spaceName: string
  words: string
  /** its priority when it is not normal */
  level?: RaisedLevel
  need?: { id: string; words: string }
  /** when it starts (scheduled) or since when it has waited (To do, a merge): for ordering and the "since" line */
  since?: number
}
/** the whole line of tasks waiting to start on this machine, as the engine has it (limits-view.ts groups and numbers it) */
export interface LimitsQueue {
  /** queued after other tasks, in the order they will go: those whose blockers are all at work first, and a first-in-line
   *  task before the others of its group */
  queued: QueueTask[]
  /** waiting for their time, soonest first */
  scheduled: QueueTask[]
  /** waiting for a go (To do), oldest first */
  todo: QueueTask[]
  /** merges waiting in a line (a merge train or a gate behind another task's merge), oldest first */
  merges: QueueTask[]
}
/** what holds work now (limits-view.ts): every task that has not started, grouped by what holds it. The held tasks keep
 *  the engine's start order; the rest are queued after other tasks, scheduled, waiting for a go or waiting to merge.
 *  The advisor's questions and the review rounds wait too. */
export interface WaitingNow {
  held: number
  groups: WaitingGroup[]
  advisor: { chat: string; task?: string; words: string }[]
  reviews: { task: string; space: string; words: string }[]
  /** queued after other tasks, one group per space in queue order */
  queued: WaitingGroup[]
  scheduled: QueueTask[]
  todo: QueueTask[]
  merges: QueueTask[]
  /** queued tasks whose wait chain ends at a task you can act on: how many, and the distinct root ids */
  behindYou: { tasks: number; roots: string[] }
  /** one line per space: what works, is held for room and is queued there now */
  spaceLines: { name: string; working: number; held: number; queued: number }[]
}
/** a pattern the + column can add: a provider, or a model key, with its words. `off`: its CLI's list of available models leaves it
 *  out (a provider none of whose models is available, or a model nothing runs on): the picker does not offer it, and a column
 *  that already names it keeps its words */
export interface LimitKnown {
  pattern: string
  name: string
  kind: 'provider' | 'model'
  off?: true
}
export interface LimitsView {
  at: number
  machine: { id: string; name: string; herdr: boolean }
  /** Machine: Everywhere and this machine, the limits to start tasks by (and Merge train when Everywhere sets it) */
  machineTable: LimitTable
  /** the quota switch (quota.switchAt, quota.switchLast) at each level it can be set at: Everywhere, this machine and each space */
  quota: LimitTable
  /** Machine, the second group: when this machine's coordinator is told (alerts) */
  alerts: LimitTable
  spaces: LimitSpaces
  /** every provider with an entry, an agent, a run or usage, with its models under it */
  providers: LimitProvider[]
  /** what the Requests column covers on this read: the period the screen picked, its words, and the days it may pick from */
  range: SummaryRange
  /** models.maxAtOnce as each level holds it, and the places its writes go to (the summary's cap editors use it) */
  caps: ModelsSummary['caps']
  /** what the + column can add */
  known: LimitKnown[]
}
/** Settings → Models → Queue (limits-view.ts queueView): what waits now and why. Read apart from the Limits & usage view: it needs
 *  none of its usage and providers, so the tab's read is cheap */
export interface QueueView {
  at: number
  waiting: WaitingNow
}

/** Settings → Models → profiles (server/live/profiles.ts): one setting a profile changes, as the preview and the answer
 *  name it */
export interface ProfileChange {
  /** the level's place id: all (Everywhere), m:<host> (this machine) or p:<host>:<space> */
  place: string
  /** the level in words: Everywhere, this machine's name, or the space's name */
  where: string
  key: string
  /** the setting in words: "Tasks · Primary · Agent", "Max tasks" */
  label: string
  /** its value now, and the one the profile gives (null: not set at that level) */
  now: string | null
  then: string | null
}
/** a change a profile would make that the setting refuses, with why */
export interface ProfileRefusal extends ProfileChange {
  error: string
}
/** one schedule of a profile (profile-schedule.ts), as the screen and the command line show it */
export interface ProfileScheduleRow {
  id: string
  /** its rule in words: "Every day at 22:00 (Madrid)" */
  words: string
  /** the time and days the editor shows: every day when days is null, else 0 for Monday to 6 for Sunday */
  form?: { time: string; days: number[] | null }
  /** also the tasks already created take the profile's task and reviewer settings */
  waiting: boolean
  on: boolean
  /** its next run in words, when it is on: "Today 22:00" */
  next?: string
  /** its last run in words: "Applied Today 22:00", "Not applied Tomorrow 8:00" */
  last?: string
}
export interface ProfileSummary {
  name: string
  /** holds Max tasks and Merge train as well as the models */
  limits: boolean
  saved: number
  applied?: number
  /** its schedules, in the order they were made */
  schedules?: ProfileScheduleRow[]
}
/** the profiles bar: what is saved, what the settings match now, and the undo point an undo restores */
export interface ProfilesView {
  profiles: ProfileSummary[]
  /** the next two scheduled applies, in words: "Next: night at 22:00, then day at 08:00" */
  next?: string
  /** the profile the settings match now (the last one applied first), or Custom */
  active: string
  /** the last apply: its profile, when (the bar says Changed since when the settings no longer match it) */
  last?: { name: string; at: number }
  /** the undo point the next undo restores, with its words: Before night, 13 Nov, 01:05 */
  undo?: { name: string; at: number; label: string }
  /** why profiles are not kept here: a worker keeps none, the main machine does */
  unavailable?: string
}
/** what applying a profile would change, and what would hold it back (a refused setting: then nothing is applied) */
export interface ProfilePreview {
  ok: boolean
  error?: string
  name?: string
  changes: ProfileChange[]
  refused: ProfileRefusal[]
  /** saved spaces that are no longer spaces: their values are skipped */
  skipped: string[]
  /** spaces added since the save: applying leaves them as they are */
  added: string[]
}

export interface Alert {
  id: string
  from: string
  title: string
  body: string
  /** where tapping it goes; focus: the message or card (by its id, or its question's) brought into view and lit up */
  go: { place: string; task?: string; focus?: string }
  /** one alert per task (its id) or coordinator question: a newer one with the same tag takes the old one's place */
  tag?: string
  /** the card it is about: where a device shows buttons on alerts, they answer it */
  card?: { chat: string; question: string; choices: { label: string; choice: number }[] }
  /** a new message in a coordinator's chat, nothing more: it buzzes only where Notify is All */
  message?: true
  /** about a task (from its agent, or what it needs): it buzzes whatever its place's Notify, which is its coordinator's */
  task?: true
}

/** A folder on a machine, for adding a space from the sidebar (home only) */
export interface FolderEntry {
  name: string
  /** as the human writes it: ~/dev/shepherdr */
  path: string
  /** has its own .git */
  repo: boolean
  /** a space already */
  added?: boolean
}

/** What a typed path is on that machine, and the folders in it */
export interface Folders {
  path: string
  exists: boolean
  /** a folder (not a file) */
  dir: boolean
  /** the repo it is in (its top folder), if any */
  repo: string | null
  added?: boolean
  entries: FolderEntry[]
  /** more folders than listed */
  more?: boolean
  /** at home: repos it likely is, the latest worked in first */
  likely?: FolderEntry[]
}

/** Adding a space from the sidebar: an existing repo, or (create) a new one made there first; its name as given */
export interface AddSpace {
  machine: string
  path: string
  name?: string
  create?: boolean
}

/* ---------- a task's worktree, read only, for its side panel ---------- */

/** the files in a task's worktree: tracked ones and new ones git doesn't ignore */
export interface TreeFiles {
  files: string[]
  /** more files than listed */
  more?: boolean
}

/** one file of a task's worktree */
export interface FileText {
  path: string
  size: number
  text?: string
  binary?: boolean
  /** only its start is shown */
  tooBig?: boolean
}

/** one file a task changed against its base */
export interface DiffFile {
  path: string
  /** a renamed file's old path */
  from?: string
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  /** lines added and taken out */
  add: number
  del: number
  binary?: boolean
}

/** what a task changed against its base (main): committed or not */
export interface Diff {
  base: string
  files: DiffFile[]
  add: number
  del: number
}

/** one changed file's unified diff */
export interface Patch {
  path: string
  text: string
  binary?: boolean
  tooBig?: boolean
}

export interface PrCheck {
  name: string
  state: 'pass' | 'fail' | 'pending' | 'skip'
  url?: string
}

/** a task's pull request on GitHub */
export interface PullRequest {
  number: number
  title: string
  state: 'open' | 'draft' | 'merged' | 'closed'
  url: string
  checks: PrCheck[]
}

/** what the side panel asks of a task's worktree */
export type WorktreeAsk = { task: string } & ({ what: 'files' } | { what: 'file'; path: string } | { what: 'diff' } | { what: 'patch'; path: string } | { what: 'pr' })

/** what the side panel asks of a task's merge run (the gate, or the pre-flight) — the log of whatever run is going, or
 *  the newest one on disk */
export type GateLogAsk = { task: string; from?: number } | { task?: string; log: string; from?: number }

/** the window of a gate log the panel shows: what the file read, plain text, with the run's live state */
export interface GateLogView {
  /** the log file's name, or null when there is none to show (no run, or the file is gone) */
  log: string | null
  /** whether a run is going for this task: the tail should be followed */
  live: boolean
  /** what the run is: the merge gate, or the pre-flight (when known) */
  kind?: 'gate' | 'preflight'
  /** when the run started (ms since the epoch), when known */
  at?: number
  /** how many lines the log holds in all */
  total: number
  /** the absolute index of lines[0] */
  from: number
  /** the window's lines, in order, plain text */
  lines: string[]
}

export interface Snapshot {
  /** the server's revision: a change advances it, while the 30-second heartbeat keeps it when the bytes are the same,
   *  so a screen can keep the object it already drew and skip the redraw (PERFC-01). A source without one is an older
   *  server, whose snapshots are always taken as new. */
  rev?: number
  name: string
  host: string
  /** every space, in the sidebar's order: each machine's home space first */
  places: Place[]
  /** the machines, as headings over their spaces, in the sidebar's order */
  machines: Machine[]
  tasks: Task[]
  automations: Record<string, Automation[]>
  /** every artifact, of every machine */
  artifacts: Artifact[]
  /** open coordinator questions, by place id (a choice card's id, or "blocked" on the CLI's own menu): counted as waiting on you */
  asks: Record<string, string>
  /** everything waiting on the human, oldest first, each once: what the Needs you view lists and every count counts */
  needs: Need[]
  /** the same needs by chat, oldest first: kept filled for plugins written for it and for machines on an older
   *  version (read `needs`: it is what the screen draws) */
  attentionRequests?: Record<string, string[]>
  settings: SettingSection[]
  /** a source like demo marks its data as fictional */
  demo?: boolean
  /** where the human's name in chat lines comes from */
  user: string
  /** when each chat (by its key) last had something new from its agent or Shepherdr (ms): it shows bold until read */
  last?: Record<string, number>
  /** how far you have read each chat (ms), the same on every device; '*': since when read marks are kept, so anything
   *  older counts as read */
  read?: Record<string, number>
  /** the sidebar's sections, as Slack's, each with its spaces in the human's order: the top ones first (Pinned, id
   *  'pinned', among them), then each machine's, its machine in order (shared/order.ts) */
  sections?: Section[]
}

/**
 * Settings → Models → Ranking: the evaluation and ranking of the models that ran finished tasks, per role. Three things feed
 * a row: the task records and the logs of Shepherdr's agents (server/live/eval-ledger.ts), the merge gates' ledger, and the
 * human's rating of the work (TaskRating). Everything here is a number something recorded; null is "not known", and the
 * ranking weighs it as neither good nor bad.
 */

/** which role's model a ranking weighs: a task's own agent, or the reviewer its rounds ran on */
export type RankingRole = 'task' | 'reviewer'

/** a named way of weighing the five subscores; custom is the human's own, kept in model-eval.json */
export type RankingPreset = 'balanced' | 'quality' | 'reliability' | 'efficiency' | 'custom'

/** how much each of a model's five subscores counts in its rank, in points (0 keeps that part out of the score) */
export interface RankingWeights {
  /** a task delivered: merged, or closed with nothing to merge */
  delivery: number
  /** the reviews and the human's ratings: rounds a task needed, first-pass work, what the human said of it */
  quality: number
  /** the merge gate and the pre-flight on its work: its change passed what checks a space requires */
  gate: number
  /** no stalls, takeovers, troubles, run-outs or reviews given back */
  stability: number
  /** time at work, human turns, tokens and cost */
  efficiency: number
}

/** what a ranking is asked for: its window, a space, a role, how to weigh it, and its sample floor */
export interface RankingQuery {
  /** the window, in days, whose finished tasks count; none: every task kept */
  days?: number
  /** one space's tasks only (its key); none: every space */
  space?: string
  role?: RankingRole
  preset?: RankingPreset
  /** the preset's weights, overridden part by part: what the screen's own sliders say */
  weights?: Partial<RankingWeights>
  /** leave out the tasks whose evidence is mixed: one that switched model, or had a review round given back */
  cleanOnly?: boolean
  /** one row per model and effort, instead of one row per model */
  byEffort?: boolean
  /** fewer tasks than this is a low sample: the row keeps its numbers and loses its rank */
  minSample?: number
}

/** what the human said of a finished task's work: the finest signal a model has */
export type RatingVote = 'up' | 'down'

/** one finished task's rating: the vote, at most 8 lower-case tags, a short note, and when it was given */
export interface TaskRating {
  vote: RatingVote
  /** what went well or badly (tests, scope, docs, rework), lower case and at most 8 */
  tags?: string[]
  /** in the human's words, at most 280 characters */
  note?: string
  /** when it was given (ms) */
  at: number
}

/** what a row suggests: keep what Settings name for the role, watch a model whose numbers moved, review one that is
 *  behaving badly, and leave alone a model with too few tasks to say anything */
export type RankingSignal = 'keep' | 'watch' | 'review' | 'low-sample'

/** each part of a row's score on its own, 0-100, or null when nothing the model recorded can say it */
export interface RankingSubScores {
  delivery: number | null
  quality: number | null
  gate: number | null
  stability: number | null
  efficiency: number | null
}

/** one space's share of a model's tasks, as the row's breakdown shows it */
export interface RankingSpaceBreakdown {
  space: string
  spaceName: string
  tasks: number
  merged: number
  avgRounds: number | null
  firstPassRate: number | null
  gatePassRate: number | null
  medianActiveMs: number | null
}

/** one of a row's newest finished tasks: the evidence behind its signal, with the human's rating when they gave one */
export interface RankingRecentTask {
  id: string
  title: string
  space: string
  spaceName: string
  outcome: 'merged' | 'closed'
  /** when it was merged or closed (ms) */
  at: number
  rounds: number
  activeMs: number | null
  /** it ran on another model after a takeover or a backup start */
  switched: boolean
  rating?: TaskRating
}

/** one model's row in Settings → Models → Ranking: its identity, its score, the numbers behind it, and the tasks that
 *  made them */
export interface RankingRow {
  /** its place among the rows that can be ranked, 1 first; null for a row with too few tasks (lowSample) or no score */
  rank: number | null
  /** the model key as usage-ledger.ts names it (claude/claude-opus-5-5, pi.spark/qwen…, opencode.opencode-go/…) */
  key: string
  /** the provider's part of the key, and its name as the screen shows it */
  provider: string
  providerName: string
  /** the CLI that ran it, and its name (Claude Code, Codex, pi, OpenCode, Antigravity) */
  harness: string
  harnessName: string
  /** the model as a row reads it, with the effort when the row is one model and effort */
  label: string
  effort?: string
  /** a model that runs on this machine or a local server, not on a provider's plan */
  local: boolean
  /** where Settings put it for this role: the chain's primary, one of its backups, or nowhere */
  configured: 'primary' | 'backup' | 'inactive'
  /** a cap of 0 at this machine blocks it (its own or its provider's): configured, but it cannot run */
  blocked: boolean
  /** the weighted score, 0-100, over the subscores it has; null when none of them can be said */
  score: number | null
  /** each part on its own, 0-100, or null */
  subScores: RankingSubScores
  /** fewer tasks than the query's minSample: its numbers stand, its rank does not */
  lowSample: boolean
  /** the finished tasks it ran on in the window */
  tasks: number
  merged: number
  closed: number
  /** merged or closed on a final commit taken without a review round */
  unreviewed: number
  /** merged ÷ tasks: a closed task delivered nothing, yet it is not a refusal either */
  mergeRate: number | null
  /** the tasks that had review rounds: the base of the review figures below */
  reviewedTasks: number
  /** the average rounds those tasks needed */
  avgRounds: number | null
  /** the share of them a single round was enough for */
  firstPassRate: number | null
  /** the share of them that needed more than one round: the rework a model causes */
  extraRoundsRate: number | null
  /** how many of them used 1, 2, 3 and 4 or more rounds */
  roundDist: [number, number, number, number]
  /** its gate runs that passed and that refused its work, and the pass rate over both */
  gatePassed: number
  gateRefused: number
  gatePassRate: number | null
  /** the same for the cheap pre-flight before a merge (merge.preflight) */
  preflightPassed: number
  preflightRefused: number
  preflightPassRate: number | null
  /** turns its agents were stalled (shepherdr stall), and the rate over its tasks */
  stalls: number
  stallRate: number | null
  /** a backup took a task over after its model could not go on, and the rate over its tasks */
  takeovers: number
  takeoverRate: number | null
  /** starting it went wrong */
  troubles: number
  /** its provider ran out (retry.ts), and how many per 10 tasks */
  runOuts: number
  runOutsPer10: number | null
  /** how often the advisor was asked about its tasks' questions, and the rate over its tasks */
  advisorCalls: number
  advisorRate: number | null
  /** how many times the human wrote to its tasks' agents, a median: many is an agent that asks instead of doing */
  medianHumanTurns: number | null
  /** how long its tasks were at work, a median: active time when the logs could say it, wall time otherwise */
  medianActiveMs: number | null
  /** which of the two that median is of; none when not even the wall time is known */
  timeSource: 'active' | 'wall' | 'none'
  medianTokens: number | null
  medianCalls: number | null
  /** pi's own cost estimate, a median: an estimate, never a bill */
  medianCost: number | null
  /** the human's ratings of its tasks: up, down, and how often each tag was named */
  ratingsUp: number
  ratingsDown: number
  ratingTags: Record<string, number>
  /** an external benchmark's number for it, when one was read (never invented here) */
  externalScore?: number
  externalVerdict?: string
  signal: RankingSignal
  /** in words, the numbers a decision would rest on: why the row was flagged, and what it has no sample for */
  reasons: string[]
  /** its tasks by space, biggest first: where the numbers came from */
  spaces: RankingSpaceBreakdown[]
  /** the newest finished tasks behind its recent behaviour, newest first */
  recent: RankingRecentTask[]
  /** with byEffort none: the slot whose effort picker opens the row, and the row a click on it edits */
  editTarget?: { row: string; slot: string }
}

export type { CatalogEvent, ModelCatalogView } from './model-catalog.ts'

/** the answer to a model-ranking action: what it was asked, what it weighed, and the rows it ranked */
export interface ModelRanking {
  at: number
  /** the query it answered, with every default filled in (days: null is every task kept) */
  query: Required<Pick<RankingQuery, 'role' | 'preset' | 'cleanOnly' | 'byEffort' | 'minSample'>> & { days: number | null; space: string | null }
  /** the weights the score used, and the human's own preset (the custom one), kept in model-eval.json */
  weights: RankingWeights
  customWeights: RankingWeights
  /** every space with tasks in the window, its key and name, for the filter */
  spaces: { key: string; name: string }[]
  /** how many finished tasks the window holds, of every model */
  totalTasks: number
  rows: RankingRow[]
  /** what each column says in its help panel, in the window's own preset and sample (shared/ranking-help.ts) */
  help: Record<string, { title: string; body: string[]; good: string }>
  /** an external benchmark has numbers the screen can show beside the recorded ones */
  hasExternalBench: boolean
}

export type Action =
  /** cid: the screen's own id for what it sent, which comes back on the message (Message.cid); reply: the id of the
      message it answers */
  /** space: sent from a needs-you card in that space's chat (CardAsk) */
  | { type: 'send'; chat: string; text: string; attachments?: string[]; cid?: string; reply?: string; space?: string }
  | { type: 'react'; chat: string; message: string; emoji: string }
  /** a secret kept at a level (all, m:<machine>, p:<machine>:<space>), or removed (null); kept on the main machine, so
      it names no chat or place to be passed on by. card: the agent's ask it answers, told once it is kept */
  | { type: 'secret'; level: string; name: string; value: string | null; card?: { chat: string; id: string } }
  /** the main machine kept a secret an agent asked for: its card says so, and its agent is told (no value) */
  | { type: 'secret-saved'; chat: string; card: string; name: string; level: string }
  /** fromAlert: a notification's button, which answers only the card the chat still waits on (an old alert's can't
      answer what came after, or a card already settled in words) */
  /** dismiss: the card closed without an answer (its Dismiss, or Esc on it) instead of a pick */
  | { type: 'answer'; chat: string; question: string; choice: number; choices?: number[]; note?: string; other?: string; fromAlert?: boolean; space?: string; dismiss?: boolean }
  /** the advisor answers this open question (Settings → Agents → Advisor): its suggestion comes back as a card to send or not */
  | { type: 'advise'; chat: string; question: string; note?: string }
  | { type: 'page-send'; chat: string; page: string; text: string }
  | { type: 'page-note'; chat: string; page: string; note: string; target?: string }
  /** an artifact's page sent something, you noted on it, or wrote about it in its viewer: to its keeper. By its place,
      so another machine's goes there */
  | { type: 'artifact-send'; place: string; artifact: string; v: number; text: string }
  | { type: 'artifact-note'; place: string; artifact: string; v: number; note: string; target?: string }
  | { type: 'artifact-say'; place: string; artifact: string; v: number; text: string }
  | { type: 'artifact-delete'; place: string; artifact: string }
  /** Mark up's notes from the shared browser, sent together into the task's chat */
  | { type: 'browser-notes'; chat: string; url: string; title?: string; viewport?: { w: number; h: number }; notes: BrowserNote[] }
  | { type: 'mode'; place: string; mode: Mode }
  /** Autopilot's Run now: wake that place's coordinator once, now (or as soon as its turn is over); refused while a
      wake waits or runs, and never for another machine's place */
  | { type: 'heartbeat'; place: string; op: 'run' }
  /** a project's automation: pause or go on, run now, remove. Only agents add or change one, through the command. By
      its place, so another machine's goes there */
  | { type: 'automation'; place: string; op: 'pause' | 'resume' | 'run' | 'remove'; name: string }
  | { type: 'model'; chat: string; model: string }
  | { type: 'effort'; chat: string; effort: string }
  | { type: 'keys'; chat: string; keys: string[] }
  | { type: 'text'; chat: string; text: string }
  | { type: 'call'; chat: string; on: boolean }
  /** place: the level it is set at, as a place id (all when none); a machine's or project's goes to that machine */
  /** capability: the screen's per-boot proof (the x-shepherdr-capability header, copied here by the server). A write of
   *  an executable setting (alerts.command and its kind) needs this or the main machine's proof, which a worker reads
   *  over its live link; the shepherdr command writes settings directly and has neither (SEC-04). */
  | { type: 'setting'; key: string; value: string | null; place?: string; capability?: string }
  /** a space's move up or down the queue in Settings → Models → Limits & usage → Spaces: every value the move writes, at the space each
   *  names (null clears it). One action, so a move happens whole or not at all and two moves cannot interleave */
  | { type: 'space-order'; moves: { place: string; value: string | null }[] }
  /** Settings → Models' bulk writes (a copy to spaces, Set for every space, a chain's edit): every value at one place (null
   *  clears it) as one write, so it lands whole or not at all, and the screen is told once. A setting the setting action
   *  handles on its own (see ownAction in settings.ts) is not in it */
  | { type: 'settings-at'; place?: string; writes: { key: string; value: string | null }[] }
  /** Settings → Models: move a whole CLI/model/effort entry, or insert one on the row's CLI, at one scope in one write */
  | ({ type: 'model-chain'; role: ChainRole; place?: string } & ChainOp)
  /** a task agent, reviewer or backup Setting changed at a level (place: a space, this machine, or none for Everywhere):
   *  the waiting tasks it reaches take what Settings name for their space, as Start with… gives each (engine retuneWaiting;
   *  a backup's: retuneBackups, for the tasks with backups of their own). dry: the counts only, for the question asked
   *  first. Running tasks keep what they run on */
  | { type: 'apply-to-waiting'; key: string; place?: string; dry?: boolean }
  /** Settings → Models: every level's model settings as one table (read only; cells write setting, chain moves write model-chain).
   *  `priority`: the table of Settings → Models → Priority instead, whose slots are each priority level's chains for the tasks'
   *  agents and their reviewers (`task.high`…): read apart, so the Routing table's read carries none of their keys */
  | { type: 'models-matrix'; place?: string; priority?: boolean }
  /** Settings → Models → Summary: per provider and model, what they run, use and ran out of, and the warnings (read only) */
  | { type: 'models-summary' }
  /** Settings → Models, "Make this the default": a level's chain of one role written at Everywhere, and the own chain of the
   *  levels in `reset` (their ids; `all`: every level that sets one) removed so they read it, in one write. With no `reset` it
   *  removes the chains of the levels that would read the very same one. The levels in `keep` go on running what they run now:
   *  where the write would change one's chain, the chain it runs now is written as its own, in the same write. Without `apply`
   *  it only answers what it would do */
  | { type: 'chain-default'; role: ChainRole; place: string; apply?: boolean; reset?: string[] | 'all'; keep?: string[] }
  /** Settings → Models, "Replace a model…": every slot that sets `from` (an agent and a model as the screen lists them) takes
   *  `to` instead, at its own level, in one write. Without `from` it only lists the models slots set; without `apply` it only
   *  answers what it would change */
  | { type: 'models-replace'; from?: { agent: string; model: string }; to?: { agent: string; model: string; effort?: string }; apply?: boolean }
  /** Settings → Models → Available models: each CLI's models with which are available, and what "Move blocked models here" would do (read only) */
  | { type: 'models-available' }
  /** "Move blocked models here": the models with a `=0` entry in models.maxAtOnce (this machine's or Everywhere's) become
   *  unavailable in their CLI's list, and those entries go, in one write. Without `apply` it only answers what it would do.
   *  Only ever asked for by the human; nothing runs it by itself */
  | { type: 'models-move-blocked'; apply?: boolean }
  /** Settings → Models → Limits & usage: every limit of this machine at each level, the spaces' and the providers' caps, with what
   *  runs and what each provider used in the period the page picked (read only) */
  | { type: 'limits-view'; period?: UsagePeriod }
  /** Settings → Models → Queue: every task that waits to start or to go on, and why (read only) */
  | { type: 'queue-view' }
  /** Settings → Models → Quotas: read each quota now, at most once a minute per provider (quotas.ts refresh) */
  | { type: 'quota-refresh' }
  /** Settings → Models → profiles: the saved profiles and what the settings match now (read only) */
  | { type: 'profiles' }
  /** save the current settings as a profile: the models, and the limits (Max tasks, Merge train) when limits is set;
   *  a name that is saved already is replaced only with force (the screen asks first) */
  | { type: 'profile-save'; name: string; limits?: boolean; force?: boolean }
  /** what applying a profile would change now (read only) */
  | { type: 'profile-preview'; name: string }
  /** apply a profile: all of it or none (a refused setting stops it); an undo point is kept first */
  | { type: 'profile-apply'; name: string }
  /** put back what the last apply changed, where it still reads as the apply left it */
  | { type: 'profile-undo' }
  /** a profile's schedule: a new one (no id: its rule as words or a time rule, waiting tasks and on or off), or a change
   *  of one (its id: any of those); the main machine only */
  | { type: 'profile-schedule'; name: string; id?: string; rule?: string; waiting?: boolean; on?: boolean }
  | { type: 'profile-schedule-remove'; name: string; id: string }
  | { type: 'profile-rename'; name: string; to: string }
  | { type: 'profile-delete'; name: string }
  /** archive a task (on: true; its agent stops first) or bring it back; chat is its agent's key (ID/Agent) */
  | { type: 'archive'; chat: string; on: boolean }
  /** pin a task to the top of its lists (on: true) or unpin it */
  | { type: 'pin'; chat: string; on: boolean }
  /** what the Priority… dialog of a task (chat: ID/Agent) shows: its priority and the log of its changes, and where each priority
   *  would move its agent once it has started: PriorityInfo */
  | { type: 'priority-info'; chat: string }
  /** give a task a priority (the human's: never held to coordinator.maxPriority), with the reason when one is given. `now`: a
   *  started agent is moved onto the priority's models at once, cutting a turn in progress, instead of at the next safe point;
   *  refused, with nothing changed, when its target is full, blocked or not installed. The answer says what happened */
  | { type: 'priority-level'; chat: string; level: PriorityLevel; why?: string; now?: boolean }
  /** pause a working task: its agent is interrupted (it stays alive) and the task is To do until written to */
  | { type: 'pause'; chat: string }
  /** stop a task: its agent and space close, it is To do and its work stays, until written to */
  | { type: 'stop'; chat: string }
  /** Send now on a message its CLI holds in its own queue: Claude Code's Ctrl+Enter, pressed only while its screen
   *  offers it */
  | { type: 'steer'; chat: string }
  /** what the restart sheet shows for a coordinator (chat: its place id) or a task's agent (ID/Agent): RestartInfo */
  | { type: 'restart-info'; chat: string }
  /** start a coordinator or a task's agent again on this CLI, model and effort (none: the CLI's own; no kind: all as
      Settings say for its role); save: as its space's Settings for its role too */
  | { type: 'restart'; chat: string; kind?: string; model?: string; effort?: string; save?: boolean }
  /** change a running agent's model/effort through its own CLI, without a restart; a CLI with no switch falls back to
   *  restart. Never done while it works or asks. The chat is read back to prove the switch (or the restart) took */
  | { type: 'live-switch'; chat: string; kind: string; model?: string; effort?: string }
  /** start a task that waits now, first in line (on a worker of the human's choosing, for it alone) */
  | { type: 'start-now'; chat: string; kind?: string; model?: string; effort?: string }
  /** the worker a task that waits starts on, for it alone, when its turn comes: it stays in line as it is */
  | { type: 'start-with'; chat: string; kind: string; model?: string; effort?: string }
  /** every coordinator of this machine's spaces whose agent runs on other than what its Settings say now, each started
   *  again as a single restart does (never a task's agent, never another machine's place): the lines, and the counts */
  | { type: 'restart-all' }
  /** pin a model to the top of its CLI's lists (on: false unpins it), on the machine that owns this chat (its picks are
      the machine's own): the answer is that CLI's pins and recents there */
  | { type: 'model-pin'; chat: string; kind: string; model: string; on: boolean }
  /** mark a task done with nothing merged (shepherdr task close); refused (held) while it holds unmerged work, unless force */
  | { type: 'close'; chat: string; force?: boolean }
  /** delete a task: its agent, herdr space, worktree, branch, chat and record; refused while it holds work, unless force */
  | { type: 'delete'; chat: string; force?: boolean }
  /** forget a space (shepherdr space remove): its folder and code stay on disk, its coordinator closes, and its open
      tasks and chat come back if it is added again; refused while one of its tasks is working */
  | { type: 'space-remove'; place: string }
  /** the sidebar's order, dragged by the human: the machines (under 'all'), or one machine's spaces
      (under its id), or a section's (under its id: 'pinned' for Pinned), or the sections at the top ('sections') or in a
      machine ('sections:<machine id>'). Kept by the machine the screen talks to, never sent on to another */
  | { type: 'order'; under: string; ids: string[] }
  /** a space into a section, or back under its machine (to: the machine's id), before another there or last */
  | { type: 'move'; id: string; to: string; before?: string }
  /** a section of the sidebar made (at the top, or inside a machine: its key) or deleted (its spaces go back under their
      machines); renamed with 'rename'. Kept as the order is */
  | { type: 'section'; op: 'new'; name: string; emoji?: string; machine?: string }
  | { type: 'section'; op: 'delete'; id: string }
  /** a machine's or space's name as it shows everywhere ('' gives it back its own); kept by the main machine (id,
      not place: never sent on to another), and nothing else changes: its folder, repo, herdr space and task ids stay */
  /** a machine's or section's emoji too: '' takes it away, none leaves it */
  | { type: 'rename'; id: string; name: string; emoji?: string }
  /** chats you have read, each up to its Snapshot.last as the screen saw it. Kept by the machine the screen talks to,
      never sent on to another */
  | { type: 'read'; chats: Record<string, number> }
  /** Settings → Models → Ranking: the ranked rows for a query (read only; its own preset is kept by ranking-weights) */
  | { type: 'model-ranking'; days?: number; space?: string; role?: RankingRole; preset?: RankingPreset; weights?: Partial<RankingWeights>; cleanOnly?: boolean; byEffort?: boolean; minSample?: number }
  /** the models each CLI lists, with when each was first and last seen (model-catalog.ts), as a ModelCatalogView (read only).
   *  refresh: each CLI's list is read first */
  | { type: 'model-catalog'; refresh?: boolean }
  /** the model tests as they stand (read only, model-tests.ts): whether the queue runs by itself, the model under test, one row for each model
   *  and the counts (ModelTestsView in model-policy.ts) */
  | { type: 'model-tests' }
  /** the human's own test of one model the admit patterns name, now (source.ts testOneModel): it answers the record it kept, or why it did not run */
  | { type: 'model-test-run'; key: string }
  /** the model policy as it stands (read only): its mode, the tasks' chain, the proposals not dismissed and the applied ones */
  | { type: 'model-policy' }
  /** apply a proposal of the policy's plan (suggest mode only): its chain, cap and list in one write, all of it or none */
  | { type: 'model-policy-apply'; id: string }
  /** keep a proposal of the plan out of it for 30 days */
  | { type: 'model-policy-dismiss'; id: string }
  /** put back what an applied proposal replaced, where the settings still read as it left them */
  | { type: 'model-policy-undo'; id: string }
  /** Settings → Models → Ranking: what the human's own preset weighs (model-eval.json keeps it) */
  | { type: 'ranking-weights'; weights: RankingWeights }
  /** what the human says of a finished task's work (null clears it): its rating of the model that did it */
  | { type: 'task-rate'; id: string; vote: RatingVote | null; tags?: string[]; note?: string }

/** an agent's terminal as herdr draws it: its recent lines (ANSI), and the pane's size in cells (none from an older
 *  machine) */
export interface TermScreen {
  ansi: string
  cols?: number
  rows?: number
}

/** the two wire forms of a chat push (PERFC-03). The full one is what a screen gets when it starts watching, after a
 *  reconnect, and what an older machine on the link path always gets. A delta has its own event type: a screen on the
 *  previous build ignores an event it does not know, so it keeps the chat it has instead of replacing it with the
 *  empty message array a delta carries. */
export type ChatEventFull = { type: 'chat'; chat: Chat; through?: number }
export type ChatEventDelta = { type: 'chat-delta'; chat: Chat; through: number } & ChatDelta

export type ServerEvent =
  | { type: 'snapshot'; snapshot: Snapshot }
  /** the screen's per-boot proof of its own writes, handed to it once over this socket (SEC-04). It is never in a
   *  snapshot or a file: a page that can POST but cannot read this socket cannot change an executable setting. */
  | { type: 'capability'; capability: string }
  | ChatEventFull
  | ChatEventDelta
  | ({ type: 'terminal'; chat: string } & TermScreen)
  | { type: 'offline'; since: number }
  /** the build of the screen the server serves: a screen on another build reloads */
  | { type: 'build'; id: string }
  | { type: 'update'; update: UpdateStatus | null }
  /** the answer to a screen's ping: its link still works */
  | { type: 'pong' }

/** how Shepherdr's last update of itself went (update.json in its folder, written by the supervisor) */
export interface UpdateStatus {
  /** ok: running the newest commit; failed: kept the running version; restarting: about to come back on a new one */
  state: 'ok' | 'failed' | 'restarting'
  /** the commit tried last, and its subject line */
  commit: string
  subject: string
  /** the commit the running build was made from */
  built: string | null
  /** the release folder (in .releases) the server runs from */
  release?: string
  error?: string
  at: number
}
