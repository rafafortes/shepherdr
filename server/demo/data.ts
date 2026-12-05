// Fictional data for the demo source: the same world the frozen prototype shows, so a reviewer can put the
// build and the prototype side by side. Nothing here is real.
import {
  apart,
  type Artifact,
  type Automation,
  type Chat,
  type LimitsQueue,
  type Machine,
  type MachineHealth,
  type Message,
  type Place,
  type PriorityMove,
  type QueueTask,
  type SettingSection,
  type Task,
  type TaskAgent,
  type TaskStatus,
} from '../../shared/types.ts'
import type { PriorityChange, RaisedLevel } from '../../shared/priority.ts'
import { startsLine } from '../../shared/when.ts'
import { firstChecklist } from '../live/heartbeat.ts'
import { nextWords, timeRule, timeWords } from '../live/trigger.ts'
import { Settings } from '../live/settings.ts'
import type { HeldFact } from '../live/limits-view.ts'
import type { Sample } from '../live/health.ts'
import { pluginCatalog, pluginsPage } from '../plugins.ts'
import type { PluginEntry } from '../../scripts/build-plugins.ts'
import { demoJobs, demoTurn } from './activity.ts'

export const DEMO_HOST = 'vm-str'

/** each machine's numbers: vm-str busy enough that a new task waits, mac's disk past its alert limit */
export const HEALTH: Record<string, MachineHealth> = {
  'vm-str': {
    meters: [
      { name: 'CPU', pct: 112, detail: 'load 17.9 on 16 cores', level: 'busy' },
      { name: 'Memory', pct: 58, detail: '18 GB of 31 GB · swap 6 GB · pressure 3%', level: 'ok' },
      { name: 'I/O', pct: 2, detail: 'the share of the last minute some task waited on I/O', level: 'ok' },
      { name: 'Disk', pct: 64, detail: 'home 64%', level: 'ok' },
    ],
    herdr: true,
    working: 4,
    max: 5,
    held: 1,
    heldWhy: 'Waiting for the machine',
    at: '14:31',
  },
  mac: {
    meters: [
      { name: 'CPU', pct: 18, detail: 'load 1.8 on 10 cores', level: 'ok' },
      { name: 'Memory', pct: 41, detail: '13 GB of 32 GB', level: 'ok' },
      { name: 'Disk', pct: 92, detail: 'home 92% · /tmp 92%', level: 'over' },
      { name: 'GPU', pct: 7, detail: 'Apple M2 Pro · memory 12%', level: 'ok' },
    ],
    herdr: true,
    working: 1,
    max: 5,
    held: 0,
    at: '14:31',
  },
}

export function places(): Place[] {
  return [
    { id: VM, name: 'home', machine: 'vm-str', home: true, level: 0, status: 'need', mode: 'regular', chat: VM },
    { id: 'p:vm-str:gtm', name: 'gtm', machine: 'vm-str', level: 2, status: 'need', mode: 'regular', chat: 'p:vm-str:gtm', githubRemote: true },
    { id: 'p:vm-str:herdr-projects', name: 'herdr-projects', machine: 'vm-str', level: 2, status: 'need', mode: 'regular', chat: 'p:vm-str:herdr-projects', githubRemote: true },
    { id: MAC, name: 'home', machine: 'mac', home: true, level: 1, status: 'need', mode: 'regular', chat: MAC },
    { id: 'p:mac:lilla-varlden', name: 'lilla-varlden', machine: 'mac', level: 2, status: 'need', mode: 'regular', chat: 'p:mac:lilla-varlden', githubRemote: false },
    { id: NAS, name: 'home', machine: 'nas', home: true, level: 1, status: 'off', mode: 'regular', chat: NAS, unreachableSince: '14:02' },
  ]
}

/** the machines, as headings over their spaces */
export function machines(): Machine[] {
  return [
    { id: 'm:vm-str', machine: 'vm-str', name: 'vm-str', status: 'idle', health: HEALTH['vm-str'] },
    { id: 'm:mac', machine: 'mac', name: 'mac', status: 'idle', health: HEALTH.mac },
    { id: 'm:nas', machine: 'nas', name: 'nas', status: 'off', unreachableSince: '14:02' },
  ]
}

/** each machine's home space: vm-str's is the main machine's, with every machine's overview */
export const VM = 'p:vm-str:~'
const MAC = 'p:mac:~'
const NAS = 'p:nas:~'

const GTM = 'p:vm-str:gtm'
const HP = 'p:vm-str:herdr-projects'
const LV = 'p:mac:lilla-varlden'

const agent = (task: string, cli: string, status: TaskAgent['status'], age: string, note: string, run?: TaskAgent['run']): TaskAgent => ({
  chat: `${task}/Agent`,
  role: 'Agent',
  cli,
  status,
  age,
  note,
  ...(run ? { run } : {}),
})

/** what a running demo agent runs on: its provider (and that provider's name), its model and its effort */
const on = (provider: string, providerName: string, model: string, effort?: string): TaskAgent['run'] => ({ provider, providerName, model, ...(effort ? { effort } : {}) })

export const STATE_LABEL = { need: 'Needs you', ready: 'Ready', merging: 'Merging', work: 'Working', scheduled: 'Scheduled', queued: 'Queued', todo: 'To do', done: 'Done' } as const

export function tasks(): Task[] {
  const list: Omit<Task, 'state' | 'on' | 'created'>[] & Partial<Task>[] = [
    {
      id: 'GTM-15',
      name: 'Fix webhook signature check',
      status: 'ready',
      place: GTM,
      sub: 'Ready to merge',
      age: '12m',
      branch: 'work/15-webhook-sig',
      pr: { number: 48, url: 'https://github.com/eliasstravik/gtm/pull/48' },
      agent: agent('GTM-15', 'Claude Code', 'ready', '12m', 'Ready to merge'),
      desc: 'The webhook handler compares signatures with !==, which leaks timing and breaks on re-encoded bodies. Check the raw body with a constant-time compare.',
      said: 'It now checks the raw body with a constant-time compare. A reviewer subagent found one issue; fixed.',
      state: 'Ready · 12m ago',
      on: 'Claude Code',
      created: 'today 09:12 by gtm (you asked in chat)',
    },
    {
      id: 'GTM-18',
      name: 'Rate limit the webhook',
      status: 'merging',
      place: GTM,
      sub: 'Running the merge gate',
      age: '4m',
      branch: 'work/18-webhook-rate-limit',
      pr: { number: 49, url: 'https://github.com/eliasstravik/gtm/pull/49' },
      agent: agent('GTM-18', 'Claude Code', 'merging', '4m', 'Running the merge gate', on('claude', 'Claude Code', 'claude-opus-5-5', 'high')),
      said: 'The webhook takes at most 20 calls a minute per sender; more get a 429 with Retry-After.',
    },
    {
      id: 'GTM-14',
      name: 'Bundle skills into the template',
      status: 'need',
      place: GTM,
      sub: 'Asks permission',
      age: '3m',
      agent: agent('GTM-14', 'Claude Code', 'need', '3m', 'Asks permission'),
      report: { msg: 'Moving the skills into the template', progress: 62, eta: 4, paused: true },
    },
    {
      id: 'GTM-16',
      name: 'Docs for the skills folder',
      status: 'need',
      place: GTM,
      sub: 'Plan to approve',
      age: '1m',
      plan: ['Add a Skills section to the README', 'One page per skill under docs/skills/', 'Print the docs link at the end of gtm init'],
      agent: agent('GTM-16', 'Claude Code', 'need', '1m', 'Plan to approve'),
    },
    {
      id: 'GTM-17',
      name: 'Changelog for the webhook fix',
      status: 'todo',
      place: GTM,
      sub: '',
      age: '20m',
      agent: agent('GTM-17', 'Claude Code', 'todo', '20m', ''),
      desc: "Add a changelog entry for the webhook signature fix in GTM-15, in the same plain words as the others. Don't start yet, wait for a go. Report done and wait for my yes before merging.",
      state: 'To do · added 20m ago',
      created: 'today 09:30 by gtm (you asked in chat)',
    },
    {
      id: 'GTM-12',
      name: 'Slack agent setup',
      status: 'done',
      place: GTM,
      sub: 'Merged',
      age: '2d',
      doneAt: Date.now() - 2 * 86_400_000,
      pr: { number: 45, url: 'https://github.com/eliasstravik/gtm/pull/45' },
      agent: agent('GTM-12', 'Claude Code', 'done', '2d', 'Merged'),
      said: 'The Slack agent answers in #gtm.',
      facts: 'PR #45 · commit 4be1c09 · checks passed (bun run test, GitHub) · review: nothing found · not proven: a real Slack workspace',
    },
    {
      id: 'HP-201',
      name: 'Pinned count is off',
      status: 'need',
      place: HP,
      sub: 'Keep Pinned as a filter, or a tab?',
      age: '2m',
      branch: 'work/201-pinned-count',
      // critical: HP-205 and HP-206 wait behind it, so its coordinator raised it (the log below says why)
      priorityLevel: 'critical',
      agent: agent('HP-201', 'Claude Code', 'need', '2m', 'Keep Pinned as a filter, or a tab?'),
      desc: 'The Pinned count says 3 with only 2 pinned projects.',
      said: 'A pinned project was counted once per task. Fixed; one choice left for you.',
      state: 'Needs you · 2m ago',
      on: 'Claude Code',
      created: 'today 10:40 by herdr-projects',
    },
    {
      id: 'HP-202',
      name: 'Voice call drops on mute',
      status: 'work',
      place: HP,
      sub: 'Reading the call helper',
      age: '8m',
      // high, raised after it started: its agent is on Codex, and High's chain starts on Claude Code, so it moves once it is idle
      priorityLevel: 'high',
      priorityMove: demoMoveWords('work', 'high'),
      agent: agent('HP-202', 'Codex', 'work', '8m', 'Reading the call helper', on('codex', 'Codex', 'gpt-6-sol', 'high')),
      report: { msg: 'Tracing why mute ends the call', progress: 40, eta: 12 },
    },
    {
      id: 'HP-203',
      name: 'Release 1.2.27',
      status: 'queued',
      place: HP,
      sub: 'After HP-202',
      age: '1h',
      after: ['HP-202'],
      agent: agent('HP-203', 'Claude Code', 'queued', '1h', 'After HP-202'),
      desc: 'Cut release 1.2.27 with the voice call fix in it: bump the version, write the changelog and tag it. Report done and wait for my yes before merging.',
      state: 'Queued · 1h ago',
      created: 'today 09:50 by herdr-projects (you asked in chat)',
    },
    {
      id: 'HP-204',
      name: 'Dark mode for rendered pages',
      status: 'todo',
      place: HP,
      sub: '',
      age: '1d',
      // OpenCode's agent (the demo shows one of each CLI): to do, so it is not running and the counts stay as they are
      agent: agent('HP-204', 'OpenCode', 'todo', '1d', ''),
      desc: "Pages rendered in chat stay light in dark mode. Give them the app’s dark colours when the screen is dark, without changing how they look in light mode. Don't start yet, wait for a go. Then plan first and wait for my yes.",
      state: 'To do · added 1d ago',
      created: 'yesterday 17:05 by herdr-projects (you asked in chat)',
    },
    {
      id: 'LV-3',
      name: 'Upload page for files',
      status: 'need',
      place: LV,
      sub: 'Question for you',
      age: '21m',
      agent: agent('LV-3', 'pi', 'need', '21m', 'Question for you', on('pi.spark', 'Spark (local)', 'qwen3.8-flash-next-mlx4-mtp-tensorfold', 'high')),
    },
    {
      id: 'LV-4',
      name: 'Kids devices list',
      status: 'need',
      place: LV,
      sub: 'Cards or one table?',
      age: '5m',
      agent: agent('LV-4', 'Claude Code', 'need', '5m', 'Cards or one table?'),
    },
    // archived: out of every list and count, in gtm's Archived view and search
    {
      id: 'GTM-9',
      name: 'Retry failed enrichments',
      status: 'done',
      place: GTM,
      sub: 'Merged',
      age: '9d',
      archived: Date.now() - 9 * 86_400_000,
      state: 'Archived · 9d ago',
      // Antigravity's agent (the demo shows one of each CLI): done, so it is not running
      agent: agent('GTM-9', 'Antigravity', 'done', '9d', 'Retry failed enrichments'),
    },
    {
      id: 'GTM-11',
      name: 'Try a second CRM',
      status: 'need',
      place: GTM,
      sub: 'Stopped',
      age: '3d',
      archived: Date.now() - 3 * 86_400_000,
      state: 'Archived · 3d ago',
      agent: agent('GTM-11', 'Codex', 'need', '3d', 'Stopped'),
    },
  ]
  const projectName = (id: string) => id.split(':').pop()!
  return list.map((t) => ({
    state: STATE_LABEL[t.status!],
    on: t.agent?.cli ?? 'Claude Code',
    created: `by ${projectName(t.place!)}`,
    desc: 'No brief yet.',
    ...t,
  })) as Task[]
}

/** the demo's time zone, Everywhere: its schedules read the same on any machine */
export const DEMO_ZONE = 'Europe/Stockholm'
const daily7 = timeRule('FREQ=DAILY;BYHOUR=7;BYMINUTE=0')
const lastFriday = timeRule('FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=8;BYMINUTE=0')

export const AUTOMATIONS: Record<string, Automation[]> = {
  [GTM]: [
    {
      name: 'Flaky tests',
      when: timeWords(daily7, DEMO_ZONE),
      what: 'Rerun the flaky test suite',
      brief: 'Run the suite three times and fix or skip any test that fails only some of the time.',
      on: true,
      time: daily7,
      next: nextWords(daily7, DEMO_ZONE),
      runs: [{ at: Date.now() - 5 * 3_600_000, task: 'GTM-41' }],
    },
    { name: 'Changelog', when: 'When a task is merged', what: 'Update the changelog', on: true, events: 'merged', next: [], runs: [] },
    { name: 'Dependency bump', when: timeWords(lastFriday, DEMO_ZONE), what: 'Bump dependencies', on: false, time: lastFriday, next: [], runs: [] },
  ],
}

/** the demo agents' artifacts (their pages are in artifacts.ts), newest first */
export function artifacts(): Artifact[] {
  const one = (id: string, title: string, place: string, by: string, when: string, at: number, extra: Partial<Artifact> = {}): Artifact => ({
    id,
    title,
    place,
    v: 1,
    at,
    when,
    by,
    keeper: by,
    thumb: true,
    versions: [{ n: 1, when, by, html: 1 }],
    ...extra,
  })
  const now = Date.now()
  return [
    one('a5', 'Board with the fixed count', HP, 'HP-201 agent', '2m', now - 120_000, {
      v: 2,
      versions: [
        { n: 2, when: '2m', by: 'HP-201 agent', note: 'Pinned counted once', html: 2 },
        { n: 1, when: '9m', by: 'HP-201 agent', html: 1 },
      ],
    }),
    one('a7', 'Upload page draft', LV, 'LV-3 agent', '21m', now - 21 * 60_000),
    one('a6', 'Disk use on vm-str', VM, 'home', '1h', now - 3_600_000),
    one('a1', 'This week across machines', VM, 'home', '3h', now - 3 * 3_600_000, {
      v: 3,
      versions: [
        { n: 3, when: '3h', by: 'home', html: 1, what: 'data' },
        { n: 2, when: '1d', by: 'home', html: 1, what: 'data' },
        { n: 1, when: '2d', by: 'home', html: 1 },
      ],
    }),
    one('a8', 'Onboarding deck', GTM, 'gtm', '2d', now - 2 * 86_400_000),
  ]
}

/** what the demo's attached files hold */
export const FILES: Record<string, () => Blob> = {
  '~/inbox/lv/mf1a2b-upload-page.svg': () =>
    new Blob(
      [
        `<svg xmlns="http://www.w3.org/2000/svg" width="390" height="844" viewBox="0 0 390 844"><rect width="390" height="844" fill="#f4f4f5"/><rect width="390" height="96" fill="#fff"/><text x="24" y="70" font-family="system-ui" font-size="22" font-weight="600" fill="#18181b">Upload files</text><rect x="24" y="128" width="342" height="180" rx="16" fill="#fff" stroke="#d4d4d8" stroke-dasharray="6 6"/><text x="195" y="224" text-anchor="middle" font-family="system-ui" font-size="16" fill="#71717a">Drop files here</text><rect x="24" y="336" width="342" height="56" rx="12" fill="#fff"/><text x="44" y="370" font-family="system-ui" font-size="15" fill="#18181b">devices.csv · 12 KB</text><rect x="0" y="508" width="390" height="336" fill="#d1d5db"/><g fill="#fff">${Array.from({ length: 30 }, (_, i) => `<rect x="${8 + (i % 10) * 38}" y="${528 + Math.floor(i / 10) * 64}" width="32" height="50" rx="6"/>`).join('')}</g><rect x="24" y="486" width="342" height="52" rx="26" fill="#2563eb" opacity="0.85"/><text x="195" y="518" text-anchor="middle" font-family="system-ui" font-size="16" font-weight="600" fill="#fff">Upload</text></svg>`,
      ],
      { type: 'image/svg+xml' },
    ),
  '~/inbox/lv/mf1a2c-devices.csv': () => new Blob(['name,model,last seen\nhall,Pixel 9,today\noffice,iPhone 17,yesterday\n'], { type: 'text/csv' }),
  // what an agent sends into its chat (shepherdr attach): a shot of the screen it fixed, and a short clip of it, each
  // taken into the chat's own inbox as the person's own attachments are
  '~/inbox/lv/mf1a2d-upload-page.png': () =>
    new Blob(
      [
        bytes(
          'iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAnUlEQVR4nO3QMQ3AIAAAQUjQUydYwf9YBc2PdLhT8Pn5nD34tm4H/J1BwaBgUDAoGBQMCgYFg4JBwaBgUDAoGBQMCgYFg4JBwaBgUDAoGBQMCgYFg4JBwaBgUDAoGBQMCgYFg4JBwaBgUDAoGBQMCgYFg4JBwaBgUDAoGBQMCgYFg4JBwaBgUDAoGBQMCgYFg4JBwaBgUDAoGBQMCi/mOgHnyr1VqQAAAABJRU5ErkJggg==',
        ),
      ],
      { type: 'image/png' },
    ),
  '~/inbox/lv/mf1a2e-upload-page.mp4': () => new Blob([bytes(DEMO_CLIP)], { type: 'video/mp4' }),
  // the still a video's tile shows, which the machine's own ffmpeg would make once
  '~/inbox/lv/mf1a2e-upload-page.mp4.poster.jpg': () =>
    new Blob(
      [
        bytes(
          '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjExLjEwMAD/2wBDAAgODhAOEBMTExMTExYVFhcXFxYWFhYXFxcZGRkdHR0ZGRkXFxkZHBwdHSAhIB4eHR4hISMjIyoqKCgxMTI8PEj/xABNAAEBAAAAAAAAAAAAAAAAAAAABgEBAQEAAAAAAAAAAAAAAAAAAAMFEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAQABgAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AlwEWCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//9k=',
        ),
      ],
      { type: 'image/jpeg' },
    ),
}

/** bytes of a small file written down as base64, so the demo needs no picture or video of its own */
const bytes = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'))

/** a second of a flat green frame, 96×64: the demo's clip */
const DEMO_CLIP =
  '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'

let mid = 0
const m = (msg: Omit<Message, 'id'>): Message => ({ id: `m${++mid}`, ...msg })

export function chats(): Record<string, Chat> {
  let hides: Message
  const c = (key: string, cli: string, messages: Message[], extra: Partial<Chat> = {}): Chat => ({ key, cli, messages: apart(messages), ...extra })
  return Object.fromEntries(
    [
      c(VM, 'Claude Code', [
        m({ who: 'you', text: 'Free up some disk space.' }),
        m({
          who: 'agent',
          text: 'Removed six worktrees of merged tasks. 14 GB back.',
          artifact: { id: 'a6', v: 1 },
          reactions: [{ emoji: '🙌', by: 'me' }],
        }),
        m({ who: 'you', text: 'What needs me today?', reactions: [{ emoji: '👀', by: 'them' }] }),
        m({
          who: 'agent',
          text: 'Seven things. gtm asks whether to rerun CI on main, GTM-15 is done and asks to merge, HP-201 needs a call on Pinned, GTM-14 and LV-3 each wait on a question, the GTM-16 plan waits for your yes, and LV-4 asks how to show the devices. The week so far:',
          artifact: { id: 'a1', v: 1 },
          reactions: [{ emoji: '👍', by: 'me' }],
        }),
      ]),
      c(GTM, 'Claude Code', [
        m({
          who: 'agent',
          text: 'CI on main failed once on a flaky test. What should I do?',
          question: { id: 'f1', title: 'Rerun CI on main?', kind: 'Form', choices: [{ label: 'Rerun it' }, { label: 'Skip the flaky test' }, { label: 'Leave it for now' }], to: 'gtm' },
        }),
      ]),
      c(HP, 'Claude Code', [
        m({ who: 'you', text: 'How is HP-202 going?', reactions: [{ emoji: '👀', by: 'them' }] }),
        m({ who: 'agent', activity: demoTurn('gtm-t1') }),
        m({ who: 'agent', text: 'Halfway. Mute stops the mic track and the helper reads that as a hang-up. HP-201 needs a call from you.' }),
        m({ who: 'you', text: 'Post the release notes to Slack when it ships.' }),
        m({
          who: 'agent',
          secret: {
            id: 'secret:demo1',
            name: 'SLACK_BOT_TOKEN',
            why: 'To post the release notes in #releases. A bot token (xoxb-…) from the Slack app is enough.',
            levels: [
              { id: HP, label: 'herdr-projects' },
              { id: 'm:vm-str', label: 'vm-str' },
              { id: 'all', label: 'Everywhere' },
            ],
          },
        }),
      ]),
      c(MAC, 'Claude Code', [m({ who: 'you', text: 'Anything going on here?' }), m({ who: 'agent', text: 'One space here besides home. LV-3 is writing the upload route.' })]),
      c(NAS, 'Claude Code', [m({ who: 'you', text: 'Did the backups run?' }), m({ who: 'agent', text: 'Backups finished at 03:00. Nothing else running.' })]),
      c(LV, 'Claude Code', [
        (hides = m({ who: 'you', text: 'The upload button hides under the keyboard on my phone:' })),
        m({ who: 'you', file: { name: 'upload-page.svg', path: '~/inbox/lv/mf1a2b-upload-page.svg' } }),
        m({ who: 'you', file: { name: 'devices.csv', path: '~/inbox/lv/mf1a2c-devices.csv' } }),
        m({ who: 'agent', text: 'Got it, and the device list too. LV-3 moves the button above the keyboard.' }),
        m({ who: 'you', text: 'Where are we?' }),
        m({ who: 'agent', text: 'LV-3 is building the upload page; LV-4 waits.' }),
        // a reply, quoting the message it answers
        m({ who: 'agent', text: 'The button now sits above the keyboard on phones. Try it on yours.', reply: { id: hides.id, who: 'you', text: hides.text! } }),
        // an agent sending its own proof into the chat (shepherdr attach): its words, then the picture and the clip it
        // took, each in the chat's own inbox as the person's own attachments are
        m({ who: 'agent', text: 'The keyboard up, and the button above it:' }),
        m({ who: 'agent', file: { name: 'upload-page.png', path: '~/inbox/lv/mf1a2d-upload-page.png' } }),
        m({ who: 'agent', text: 'And the same on a short clip:' }),
        m({ who: 'agent', file: { name: 'upload-page.mp4', path: '~/inbox/lv/mf1a2e-upload-page.mp4' } }),
      ]),
      c('GTM-12/Agent', 'Claude Code', [m({ who: 'you', text: 'Set up the Slack agent.' }), m({ who: 'agent', text: 'Done and merged two days ago. The bot answers in #gtm.' })], { finished: true }),
      c('GTM-15/Agent', 'Claude Code', [
        m({ who: 'you', text: 'Fix the webhook signature check.', reactions: [{ emoji: '👍', by: 'them' }] }),
        m({ who: 'agent', activity: demoTurn('gtm15-t1') }),
        m({
          who: 'agent',
          text: 'Done. It now checks the raw body with a constant-time compare. A reviewer subagent found one issue (the body was re-encoded before the compare); fixed, and the checks pass.',
        }),
        m({
          who: 'agent',
          text: 'You asked to say yes before merging.',
          question: { id: 'f2', title: 'Merge GTM-15?', kind: 'Form', choices: [{ label: 'Merge' }, { label: 'Not yet' }], to: 'GTM-15 agent' },
        }),
      ]),
      c('GTM-16/Agent', 'Claude Code', [
        m({ who: 'you', text: 'Write docs for the skills folder.' }),
        // another agent's message: a row of its own, naming the sender it declared and the pane it writes from. Above the
        // plan, never after it: the alert and the app find the card a task waits on by reading back from its chat's last
        // row, so a row that is no card after an unanswered one would hide the plan from the phone (SHE-19)
        m({
          who: 'peer',
          peer: { name: 'gtm coordinator', pane: 'w74:p1', space: 'gtm' },
          text: 'Relayed from the operator: the docs link goes at the end of gtm init too — put it in the plan.',
        }),
        m({
          who: 'agent',
          text: 'Here is my plan. Nothing in the repo changes until you say yes.',
          question: {
            id: 'f6',
            title: 'Plan for GTM-16',
            kind: 'Plan',
            steps: ['Add a Skills section to the README', 'One page per skill under docs/skills/', 'Print the docs link at the end of gtm init'],
            choices: [{ label: 'Approve the plan' }, { label: 'Send it back with a note' }],
            noteRequiredFor: 1,
            to: 'GTM-16 agent',
          },
        }),
      ]),
      c('GTM-14/Agent', 'Claude Code', [
        m({ who: 'you', text: 'Bundle the skills folder into the starter template.' }),
        m({
          who: 'agent',
          text: 'Copied the seven skills. Two things changed:\n\n- `gtm init` now copies `skills/` into new projects\n- the template README lists each skill\n\n```\n$ gtm init demo\n✓ 7 skills copied\n✓ README updated\n```\n\nRunning the check now.',
        }),
        m({
          who: 'agent',
          question: {
            id: 'f4',
            title: 'Allow: rm -rf template/skills/old?',
            kind: 'Form',
            choices: [{ label: 'Yes' }, { label: "Yes, and don't ask again in this project" }, { label: 'No, and tell it what to do instead' }],
            to: 'GTM-14 agent',
            asks: 'Claude Code asks',
          },
        }),
        m({ who: 'you', text: 'Also update the README.', waiting: true, waitsFor: 'menu' }),
      ]),
      c('HP-201/Agent', 'Claude Code', [
        m({ who: 'agent', text: 'Here is the board as it is now: the count says 3 with only 2 pinned.', artifact: { id: 'a5', v: 1 } }),
        m({
          who: 'agent',
          text: 'A pinned project was counted once per task. Fixed.',
          artifact: { id: 'a5', v: 2 },
        }),
        m({
          who: 'agent',
          text: 'One choice left.',
          question: { id: 'f3', ordinary: true, title: 'Where should Pinned live?', kind: 'Form', choices: [{ label: 'A filter on the filter row' }, { label: 'Its own tab' }], to: 'HP-201 agent' },
        }),
      ]),
      c('HP-204/Agent', 'OpenCode', [
        m({ who: 'you', text: 'Dark mode for rendered pages\n\n' + (tasks().find((t) => t.id === 'HP-204')?.desc ?? '') }),
        m({ who: 'agent', text: 'Got it: dark pages, plan first. I’ll wait for your go.' }),
      ]),
      c('HP-203/Agent', 'Claude Code', [
        m({
          who: 'you',
          text:
            'Release 1.2.27\n\n' +
            (tasks().find((t) => t.id === 'HP-203')?.desc ?? '') +
            '\n\nQueued: this task waits for HP-202 to be done. Don’t start the work yet: reply in one line that you have the brief, and end your turn.',
        }),
        m({ who: 'agent', text: 'Got it: release 1.2.27 once HP-202 is done.' }),
      ]),
      c('GTM-17/Agent', 'Claude Code', [
        m({ who: 'you', text: 'Changelog entry for the webhook fix\n\n' + (tasks().find((t) => t.id === 'GTM-17')?.desc ?? '') }),
        m({ who: 'agent', text: 'Got it. I’ll write the entry once you say go.' }),
      ]),
      c(
        'HP-202/Agent',
        'Codex',
        [
          m({ who: 'you', text: 'The voice call drops when I mute. Find out why.' }),
          m({ who: 'agent', activity: demoTurn('hp202-t1') }),
          m({ who: 'agent', text: 'Reading the call helper. Mute stops the mic track, and the helper takes that as a hang-up.' }),
          m({ who: 'you', text: 'Fix it, and check it with the voice tests.' }),
        ],
        { working: true, live: demoTurn('hp202-live', true), jobs: demoJobs() },
      ),
      c('LV-3/Agent', 'pi', [
        m({
          who: 'agent',
          text: 'Writing the upload route. Files go to the shared folder.',
          artifact: { id: 'a7', v: 1 },
        }),
        m({
          who: 'agent',
          question: {
            id: 'f5',
            title: 'Which upload limit?',
            kind: 'Question',
            choices: [
              { label: '50 MB per file', description: 'Fits photos and short videos' },
              { label: '500 MB per file', description: 'Fits long videos; slower on the NAS' },
              { label: 'No limit', description: 'Anything goes; the disk can fill up' },
            ],
            other: true,
            to: 'LV-3 agent',
          },
        }),
      ]),
      c('LV-4/Agent', 'Claude Code', [
        m({ who: 'you', text: 'Make a list of the kids devices.' }),
        m({
          who: 'agent',
          text: 'The data is wired up. One choice before I build the screen.',
          question: {
            id: 'f7',
            ordinary: true,
            title: 'How should the devices show?',
            kind: 'Form',
            choices: [
              { label: 'Cards per device, grouped by kid', description: 'Reads well on a phone' },
              { label: 'One sortable table', description: 'Denser; best on a desktop' },
            ],
            to: 'LV-4 agent',
          },
        }),
      ]),
    ].map((x) => [x.key, x]),
  )
}

/** the health sample the demo's machine shows (HEALTH, vm-str: 17.9 on 16 cores, 58% of memory, 6 GB of swap), as the Limits page reads it */
export function demoSample(): Sample {
  return {
    at: Date.now(),
    cores: 16,
    load: 17.9,
    load5: 17.9,
    cpuSome: 31.2,
    memSome: 3.4,
    ioSome: 1.8,
    memTotal: 31 * 2 ** 30,
    memUsed: 18 * 2 ** 30,
    swapTotal: 8 * 2 ** 30,
    swapUsed: 6 * 2 ** 30,
    disks: [{ path: '~', pct: 64, freeGb: 90, dev: 1 }],
    gpus: [],
  }
}

/** what holds the demo's tasks for Settings → Models → Limits & usage' Waiting now: a fiction like the rest of the demo, in the shape the
 *  live engine holds them. A space's group reads its settings (gtm's cap) and its working tasks */
export function heldFor(
  s: Settings,
  workingIn: Record<string, number>,
  /** a provider at the quota switch point that holds a task of gtm whose chain has nowhere else to go (the space waits for the
   *  refill): its name, its window in words, and the short line of its row */
  quota?: { name: string; words: string; short: string },
): { held: HeldFact[]; advisor: { chat: string; task?: string; words: string }[]; reviews: { task: string; space: string; words: string }[] } {
  const cap = s.spaceMax('gtm')
  const held: HeldFact[] = [
    { id: 'HP-204', space: 'herdr-projects', spaceName: 'herdr-projects', why: 'machine', words: 'Waiting for the machine' },
    ...(quota ? [{ id: 'GTM-23', space: 'gtm', spaceName: 'gtm', why: 'model' as const, words: `Waiting: ${quota.short}`, quota: { name: quota.name, words: quota.words } }] : []),
    ...(cap === null
      ? []
      : [{ id: 'GTM-17', space: 'gtm', spaceName: 'gtm', why: 'space' as const, words: 'Waiting for a free slot of gtm', entry: { name: 'gtm', count: workingIn.gtm ?? 0, max: cap } }]),
  ]
  return {
    held,
    advisor: [{ chat: 'HP-201/Agent', task: 'HP-201', words: "HP-201's agent asks: Keep Pinned as a filter, or a tab?" }],
    reviews: [{ task: 'GTM-15', space: 'gtm', words: 'Waits for a reviewer: pi · Spark (local) (4 of 4 at once)' }],
  }
}

/** the whole line of waiting tasks for Settings → Models → Limits & usage' Waiting now, in the demo's fiction. The To do ones are the
 *  demo's own tasks; the others are fixtures like heldFor's, so a reviewer can see every kind on the page. HP-205 and
 *  HP-206 form a chain whose root, HP-201, waits on you (as its question in the chat shows). None comes due here. */
export function queueFor(tasks: Task[], s: Settings): LimitsQueue {
  const now = Date.now()
  const zone = s.get('time.zone') || DEMO_ZONE
  const queued: QueueTask[] = [
    { id: 'HP-203', space: 'herdr-projects', spaceName: 'herdr-projects', words: 'After HP-202' },
    // High: its coordinator raised it too, as it waits behind the critical HP-201 (no task of the list: a fixture, like the rest)
    { id: 'HP-205', space: 'herdr-projects', spaceName: 'herdr-projects', words: 'After HP-201', level: 'high', need: { id: 'HP-201', words: 'waits for your reply' } },
    { id: 'HP-206', space: 'herdr-projects', spaceName: 'herdr-projects', words: 'After HP-205', need: { id: 'HP-201', words: 'waits for your reply' } },
  ]
  const at = now + 2 * 3_600_000
  const scheduled: QueueTask[] = [{ id: 'GTM-20', space: 'gtm', spaceName: 'gtm', words: startsLine(at, now, zone), since: at }]
  const todo: QueueTask[] = [
    // HP-204 is held here, and GTM-17 is the space-held task: neither is a To do task in this section
    ...tasks
      .filter((t) => t.status === 'todo' && !['HP-204', 'GTM-17'].includes(t.id))
      .map((t) => ({
        id: t.id,
        space: t.place.split(':')[2] ?? '~',
        spaceName: t.place.split(':')[2] ?? 'home',
        words: `Added ${t.age} ago`,
        ...(t.priorityLevel ? { level: t.priorityLevel } : {}),
        since: now,
      })),
    { id: 'GTM-22', space: 'gtm', spaceName: 'gtm', words: 'Added 2h ago', since: now },
  ]
  const merges: QueueTask[] = [{ id: 'GTM-19', space: 'gtm', spaceName: 'gtm', words: "Waiting for GTM-18's merge", since: now - 10 * 60_000 }]
  return { queued, scheduled, todo, merges }
}

/** Replies the demo agents give once a question is answered. */
export const REPLIES: Record<string, string> = {
  f1: 'On it. Rerunning CI on main now.',
  f2: 'Merged into main.',
  f3: 'Going with that. Building it now.',
  f4: 'Thanks, carrying on.',
  f5: 'Going with that.',
  f6: 'Thanks. Building it now.',
  f7: 'Going with that. Building it now.',
}

/** the chains vm-str sets for the priorities of the tasks' agents: High starts on Claude Code (Opus 5.5, high) with Codex behind
 *  it, Critical on Claude Code (Opus 5.5, xhigh); no priority of the reviewer sets one, so those follow Normal */
const DEMO_LEVEL_CHAINS = {
  'task.high.agent': 'Claude Code',
  'task.high.model': 'Opus 5.5',
  'task.high.effort': 'high',
  'task.high.fallback': 'Codex',
  'task.high.fallbackModel': 'GPT-6-Sol',
  'task.high.fallbackEffort': 'high',
  'task.critical.agent': 'Claude Code',
  'task.critical.model': 'Opus 5.5',
  'task.critical.effort': 'xhigh',
}

/** the primary of each priority's chain on vm-str, as the harness words say it (server/live/restart.ts harnessWords) */
const DEMO_LEVEL_TARGET: Record<RaisedLevel, { cli: string; words: string }> = {
  high: { cli: 'Claude Code', words: 'Claude Code (Opus 5.5, high)' },
  critical: { cli: 'Claude Code', words: 'Claude Code (Opus 5.5, xhigh)' },
}

/** what a started task's move waits for, by its status: a turn, an answer, or a review round (levelMoveWait's words) */
const DEMO_MOVE_WAIT: Partial<Record<TaskStatus, string>> = {
  work: 'once it is idle: its turn is running',
  need: 'once you have answered: it asks you something',
  ready: 'once that is over: a review round, or its way into main, is under way',
  merging: 'once that is over: a review round, or its way into main, is under way',
}

/** a started task's pending move in the words its row says (the engine's levelMoveWords) */
export function demoMoveWords(status: TaskStatus, level: RaisedLevel): string {
  return `Moves to ${DEMO_LEVEL_TARGET[level].words}, its ${level} priority's models, ${DEMO_MOVE_WAIT[status] ?? 'within seconds: it is idle'}.`
}

/** where a raise of this task to `level` would move its agent, as the Priority… dialog reads it: none for a task that has not
 *  started, and none where it runs on that chain's primary already (a Claude Code agent below Critical is taken to run High's) */
export function demoPriorityMove(t: Task, level: RaisedLevel): PriorityMove | undefined {
  const waits = DEMO_MOVE_WAIT[t.status]
  if (!waits || t.archived) return undefined
  const target = DEMO_LEVEL_TARGET[level]
  const cross = t.agent?.cli !== target.cli
  if (!cross && level === 'high') return undefined
  const working = t.status === 'work'
  return {
    to: target.words,
    cross,
    cost: [
      working ? 'its working turn is cut short' : 'it is between turns, so no turn is cut',
      cross ? `it starts a fresh session on ${target.cli}, with the brief, the commits and the recent chat` : 'its session resumes on the new model and effort',
    ],
    waits,
  }
}

/** the changes of priority the demo's tasks went through (a task's log, newest last) */
export function demoPriorityLogs(): Record<string, PriorityChange[]> {
  const now = Date.now()
  return {
    'HP-201': [{ at: now - 25 * 60_000, by: 'herdr-projects coordinator', from: 'normal', to: 'critical', why: 'Blocks HP-205 and HP-206, which wait for it' }],
    'HP-202': [{ at: now - 6 * 60_000, by: 'the human', from: 'normal', to: 'high', why: 'The voice call fix gates the release' }],
  }
}

/** each demo machine's defaults: a few set (high effort on vm-str, gtm's tasks on Codex, mac's max 3 tasks); the main
 *  one's Everywhere is the other's too */
export function settingStores() {
  return {
    // vm-str sets the chains of two priorities for the tasks' agents (Models by priority): the rest follow Normal
    'vm-str': new Settings({
      everywhere: { 'time.zone': DEMO_ZONE },
      // the model policy in suggest mode, so the demo's plan proposes a free model its catalog holds (opencode/demo-nova-free)
      machine: { 'task.effort': 'high', ...DEMO_LEVEL_CHAINS, 'models.policy': 'suggest' },
      spaces: { gtm: { 'task.agent': 'Codex', 'space.maxTasks': '2' } },
    }),
    mac: new Settings({ everywhere: { 'time.zone': DEMO_ZONE }, machine: { 'machine.maxTasks': '3' }, spaces: {} }),
  }
}

/** the live catalog at its levels, as an install shows it; alerts on two devices. `checklists`: each place's
 *  HEARTBEAT.md as edited here, else its first one */
/** the plugins of the demo install (a build with plugins of your own shows its own): the base ones, voice replaced by
 *  one of the human's own, and a stand-up plugin of theirs (none failing: the screen would say so at its top, over
 *  every screen the tests measure) */
export const DEMO_PLUGINS: PluginEntry[] = [
  ...['places', 'coordinators', 'tasks', 'chat', 'reactions', 'artifacts', 'terminal', 'worktree', 'browser', 'health', 'alerts', 'keyboard', 'autopilot'].map((name) => ({
    name,
    from: 'base' as const,
    on: true,
  })),
  { name: 'voice', from: 'user', overrides: true, on: true },
  { name: 'standup', from: 'user', on: true },
]

export function settings(stores = settingStores(), checklists: Record<string, string> = {}, pluginsOff: string[] = []): SettingSection[] {
  const checklist = (id: string) => checklists[id] ?? firstChecklist(id === VM ? 'main' : id.endsWith(':~') ? 'home' : 'space')
  const r = (label: string, value: string, key: string, more: Partial<SettingSection['rows'][number]> = {}) => ({ label, value, key, ...more })
  const devices = ['This phone', 'this Mac']
  const own = (x: SettingSection) => !['Plugins', 'Machines'].includes(x.name)
  return [
    ...stores['vm-str'].sections(devices, [], null, 'vm-str', ['~', 'gtm', 'herdr-projects'], 'vm-str', checklist).filter(own),
    ...stores.mac.sections(devices, [], null, 'mac', ['~', 'lilla-varlden'], 'mac', checklist).filter((x) => own(x) && x.machine === 'mac'),
    pluginsPage(
      (pluginCatalog.some((p) => p.from === 'user') ? pluginCatalog : DEMO_PLUGINS).map((p) => ({ ...p, on: p.on && !pluginsOff.includes(p.name) })),
      pluginsOff,
    ),
    {
      name: 'Machines',
      about: 'Every machine Shepherdr reaches, and how it is now.',
      rows: [r('vm-str', 'Main · reachable', '', { fixed: true }), r('mac', 'Reachable', '', { fixed: true }), r('nas', "Can't reach since 14:02", '', { fixed: true })],
    },
  ]
}

export const ASKS: Record<string, string> = { [GTM]: 'f1' }

/** the secrets the demo keeps: names and when, with values no one sees */
export function secrets() {
  const day = 86_400_000
  return {
    all: { OPENAI_API_KEY: { value: 'demo', at: Date.now() - 12 * day } },
    'm:vm-str': { GITHUB_TOKEN: { value: 'demo', at: Date.now() - 3 * day } },
    [GTM]: { STRIPE_SECRET_KEY: { value: 'demo', at: Date.now() - 2 * 3_600_000 }, HUBSPOT_TOKEN: { value: 'demo', at: Date.now() - 30 * day } },
  }
}

/** each machine's folders under home, for adding a project: a trailing * marks a repo */
export const FOLDERS: Record<string, string[]> = {
  'vm-str': ['dev/gtm*', 'dev/herdr-projects*', 'dev/shepherdr*', 'dev/website*', 'dev/scratch', 'dev/scratch/ideas', 'Documents', 'notes'],
  mac: ['dev/lilla-varlden*', 'dev/recipes*', 'Desktop', 'Documents'],
}
