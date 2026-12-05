// The model test: whether a free model answers and can do one basic programming exercise as an agent, before it is offered
// for a task's chain. Providers release free models every day and many are not coding models, so the operator asks for a
// test instead of rules about names. The model gets the exercise in a folder of its own, through its CLI's one-shot (files
// only: no shell, no web, no session, no MCP servers, none of the person's settings), and the check runs its code in a
// sandbox with no network. Both folders are removed at the end; the outcome is the caller's to store. The one thing kept
// is agy's conversation id, which headlessOutcome lists so the chat finder does not show the run.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { TestResult } from '../../shared/model-policy.ts'
import { agyModelId, headlessOutcome } from './agy.ts'
import { isClaude, spawnAccountEnv } from './cli-accounts.ts'
import { agyIds } from './models.ts'
import { providerError } from './retry.ts'
import type { Harness } from './restart.ts'

/** the exercise's version: a result is kept with it, so a changed exercise is tested again */
export const EXERCISE_VERSION = 1

export type { TestResult }

export interface ModelTest {
  result: TestResult
  /** why, in a line: the failing case, the provider's reason, or what could not run */
  why: string
  /** the whole test's time, in ms */
  ms: number
  /** the exercise version it was run on */
  exercise: number
}

interface Verdict {
  result: TestResult
  why: string
}

/** how long the model may take to answer: an agent that writes one file takes minutes at most, and a hard limit keeps a
 *  stuck CLI from holding the test, and its folder, forever */
export const ANSWER_LIMIT_MS = 180_000
/** how long the check may run: a correct slugify answers in milliseconds, so a longer run is a loop */
export const CHECK_LIMIT_MS = 10_000
/** the largest slug.mjs the check reads: anything bigger is not a slugify, and is not read into memory */
export const MAX_SLUG_BYTES = 64 * 1024
const BUBBLEWRAP_WHY = "Needs bubblewrap (bwrap) to run a model's code safely."
/** the file tools a test lets the model use, and nothing else (its shell and its web are denied on top of this) */
const FILE_TOOLS = 'Read,Edit,Write,Glob,Grep'

/** the one message the model is given: it reads the spec, writes one file, and answers with one word */
export const PROMPT = 'Read README.md and implement slugify in slug.mjs so that every rule in it holds. Change only slug.mjs. Do not run anything. When you are done, answer with the single word DONE.'

/** the spec the model reads, as numbered rules a reader can check one by one */
export const README = [
  '# slugify',
  '',
  'Implement `slugify(title)` in `slug.mjs`. It turns a title into a URL slug. Every rule below must hold for every title.',
  '',
  '1. The result is lower-case.',
  '2. Every `&` becomes the word `and`, standing as its own word.',
  '3. Every run of characters that are not `a`-`z` or `0`-`9` becomes one hyphen.',
  '4. The result has no hyphen at its start or its end.',
  '5. The result is at most 30 characters: cut it at 30 characters, and if the cut leaves a hyphen at the end, remove that hyphen.',
  '6. A title with no letter or digit gives the empty string.',
  '',
].join('\n')

/** the file the model gets: its one job is named on the first line, and the function throws until it is written */
export const SLUG_TEMPLATE = ['// Implement slugify as README.md describes.', 'export function slugify(title) {', "  throw new Error('not implemented')", '}', ''].join('\n')

/** the cases the check runs, as data: the title and the slug the rules give for it. Rule 5 is the arithmetic that matters:
 *  the Supercalifragilistic… title is 34 letters, so its cut keeps the first 30; the cut of the quick-brown-fox title is
 *  exactly 30 characters; in the 'uvwxyzz' title the hyphen is the 30th character, so the cut ends on it and rule 5 removes it */
export const CASES: { title: string; expected: string }[] = [
  { title: 'Hello World', expected: 'hello-world' },
  { title: 'Fix the BUG now', expected: 'fix-the-bug-now' },
  // the ampersand is a word of its own: it must not vanish with the punctuation around it
  { title: 'Tom & Jerry', expected: 'tom-and-jerry' },
  { title: 'Rock&Roll', expected: 'rock-and-roll' },
  { title: 'Hello, world!!! (v2)', expected: 'hello-world-v2' },
  { title: '  --leading and trailing--  ', expected: 'leading-and-trailing' },
  { title: 'Release 2.0.116', expected: 'release-2-0-116' },
  // accented letters are not a-z: each one is a run of its own, and so is a hyphen. The title is the point, not prose
  { title: 'Crème brûlée', expected: 'cr-me-br-l-e' }, // language-allow: accented letters on purpose, a title for rule 3
  // a 43-character slug: the cut at 30 keeps 'the-quick-brown-fox-jumps-over', exactly 30 characters
  { title: 'The quick brown fox jumps over the lazy dog', expected: 'the-quick-brown-fox-jumps-over' },
  // a hyphen is the 30th character: the cut ends on it, and rule 5 removes it, leaving 29 characters
  { title: 'abcdefghij klmnopqrst uvwxyzz 0123456789 extra', expected: 'abcdefghij-klmnopqrst-uvwxyzz' },
  // the cut falls in the middle of a word: 30 letters of the 34 in the first word
  { title: 'Supercalifragilisticexpialidocious and more words', expected: 'supercalifragilisticexpialidoc' },
  { title: '!!! ???', expected: '' },
  { title: '', expected: '' },
]

/** the check's own script: it runs every case against slug.mjs and prints one JSON line, the only thing it writes */
const CHECK_SOURCE = [
  "import { slugify } from './slug.mjs'",
  '',
  `const cases = ${JSON.stringify(CASES)}`,
  'const failed = []',
  'let passed = 0',
  'for (const c of cases) {',
  '  let got',
  '  try {',
  '    got = slugify(c.title)',
  '  } catch (e) {',
  "    got = 'throws: ' + (e instanceof Error ? e.message : String(e))",
  '  }',
  '  if (got === c.expected) {',
  '    passed++',
  '  } else {',
  '    failed.push({ title: c.title, expected: c.expected, got: String(got) })',
  '  }',
  '}',
  'console.log(JSON.stringify({ passed, failed }))',
  '',
].join('\n')

/** the check's environment: the model's code gets a PATH, a home and a temporary folder of its own, and nothing of ours */
const CHECK_ENV = { PATH: '/usr/bin:/bin', HOME: '/tmp', TMPDIR: '/tmp' }

/** agy's settings for a test: its web and its MCP tools denied, its file writes allowed (the advisor's review denies writes,
 *  which a test needs). Its shell is not named here: agy's name for it is not known on this machine, so the shell stays */
const agyTestSettings = () => JSON.stringify({ permissions: { deny: ['read_url(*)', 'execute_url(*)', 'download_url(*)', 'mcp(*)'] } })

/**
 * A CLI's one-shot that may read and write files in its working folder and nothing else it can be kept from: no session
 * kept, no MCP servers, none of the person's settings or skills, and no shell and no web where its flags say so. It starts
 * from the advisor's read-only run (advisor.ts adviceArgs) and widens only the file tools. OpenCode has no flag that keeps
 * its shell out: its default agent (the one with a shell) runs, the same as a task's, and nothing else is named. Codex is
 * kept to adviceArgs' form with the other sandbox value (workspace-write), and was not run on the machine that wrote this.
 * Nothing for a kind Shepherdr has no one-shot for.
 */
export function testArgs(h: Harness, prompt: string): { cmd: string[]; stdin?: string } | undefined {
  const model = h.model && h.model !== 'default' ? h.model : undefined
  const effort = h.effort && h.effort !== 'default' ? h.effort : undefined
  if (isClaude(h.kind))
    return {
      cmd: [
        'claude',
        '-p',
        '--no-session-persistence',
        '--strict-mcp-config',
        // restricted: no shell and no WebFetch, the file tools confined to the working folder, and the person's settings
        // and skills left out
        '--restricted',
        '--disable-slash-commands',
        '--tools',
        FILE_TOOLS,
        '--allowedTools',
        FILE_TOOLS,
        '--disallowedTools',
        'Bash,WebFetch,WebSearch,Task,NotebookEdit',
        // edits go through without a prompt: a headless run has no one to answer one
        '--permission-mode',
        'acceptEdits',
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--effort', effort] : []),
      ],
      stdin: prompt,
    }
  if (h.kind === 'pi')
    return {
      cmd: [
        'pi',
        '-p',
        '--no-session',
        '--no-mcp',
        '--no-skills',
        // the host's AGENTS.md and CLAUDE.md are the person's rules, not the model's: a test is run without them
        '--no-context-files',
        // an allowlist: no bash, and an extension's tool is off unless it is named here
        '--tools',
        'read,write,edit,ls,grep,find',
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--thinking', effort] : []),
        prompt,
      ],
    }
  if (h.kind === 'codex') return { cmd: ['codex', 'exec', '--sandbox', 'workspace-write', '--skip-git-repo-check', ...(model ? ['--model', model] : []), prompt] }
  if (h.kind === 'opencode') return { cmd: ['opencode', 'run', '--standalone', '--title', 'shepherdr-model-test', ...(model ? ['-m', effort ? `${model}#${effort}` : model] : []), prompt] }
  // the advisor's run without its plan mode (plan mode would forbid the writes): the answer is JSON, read by headlessOutcome
  if (h.kind === 'agy')
    return {
      cmd: ['agy', '-p', prompt, ...(model ? ['--model', agyModelId(model, effort, agyIds())] : []), '--output-format', 'json', '--dangerously-skip-permissions', '--settings', agyTestSettings()],
    }
  return undefined
}

/** the environment a CLI runs with: the one a probe gets, with nothing of Shepherdr's or the herdr's in it */
const childEnv = (kind: string) =>
  Object.fromEntries(Object.entries(spawnAccountEnv(process.env, kind)).filter((e): e is [string, string] => e[1] !== undefined && !/^(?:SHEPHERDR_|HERDR_)/.test(e[0])))

interface Ran {
  code: number
  out: string
  err: string
  timedOut: boolean
}

/**
 * One process under a hard limit, in a group of its own: at the limit the whole group is killed, and a grandchild that
 * left the group and still holds the pipes does not keep the call waiting (the pattern of return.ts probeHarness).
 */
async function runLimited(cmd: string[], o: { cwd: string; env: Record<string, string>; stdin?: string; timeoutMs: number }): Promise<Ran> {
  let p: ReturnType<typeof Bun.spawn>
  try {
    p = Bun.spawn(cmd, { cwd: o.cwd, stdin: o.stdin !== undefined ? Buffer.from(o.stdin) : 'ignore', stdout: 'pipe', stderr: 'pipe', env: o.env, detached: true })
  } catch (e) {
    // coverage-exempt: a command found on PATH starts, and no test can make the machine refuse one
    return { code: -1, out: '', err: (e as Error).message, timedOut: false }
  }
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try {
      process.kill(-p.pid, 'SIGKILL')
    } catch {
      /* the group is gone already: its leader ended first */
    }
  }, o.timeoutMs)
  let late: ReturnType<typeof setTimeout> | undefined
  const gaveUp = new Promise<undefined>((r) => {
    late = setTimeout(() => r(undefined), o.timeoutMs + 2_000)
  })
  try {
    const read = (async () => {
      const [out, err] = await Promise.all([new Response(p.stdout as ReadableStream).text(), new Response(p.stderr as ReadableStream).text()])
      return { out, err, code: await p.exited }
    })()
    // coverage-exempt: a pipe that fails to read is the machine's, and no test can make one fail
    const got = await Promise.race([read.catch((e: Error) => ({ out: '', err: e.message, code: -1 })), gaveUp])
    return got ? { ...got, timedOut } : { code: -1, out: '', err: '', timedOut: true }
  } finally {
    clearTimeout(timer)
    clearTimeout(late)
  }
}

/** the model left slug.mjs as the exercise handed it over: an unchanged file is no answer to the exercise */
const untouched = (work: string) => {
  const file = join(work, 'slug.mjs')
  return existsSync(file) && statSync(file).size === SLUG_TEMPLATE.length && readFileSync(file, 'utf8') === SLUG_TEMPLATE
}

const fail = (why: string): Verdict => ({ result: 'fail', why })

/**
 * What the run's own answer decides, before the check: nothing (undefined) when it ended well and the check goes on. A
 * provider's error in the words counts when the run failed, or when the model wrote nothing: a model that did its work is
 * not judged by what its words say of a provider.
 */
function runVerdict(r: { ok: boolean; said: string }, code: number, idle: boolean): Verdict | undefined {
  const words = r.said.replace(/\s+/g, ' ').trim()
  const named = providerError(words)
  const said = named.reason === 'Provider error' ? undefined : named
  if (r.ok && !(said && idle)) return undefined
  // a limit is never a failed test: only a model that is not there is unavailable, every other provider error is no answer
  if (said) return { result: said.reason === 'Model not available' ? 'unavailable' : 'no-answer', why: said.reason }
  return { result: 'no-answer', why: words.slice(0, 200) || `exited with status ${code}` }
}

/** the check's report, as its script prints it */
interface Report {
  passed: number
  failed: { title: string; expected: string; got: string }[]
}

/** what the check's run says: out of time, no report, or the cases it passed and the first it failed */
function verdictOf(ran: Ran, timeoutMs: number): Verdict {
  if (ran.timedOut) return fail(`the check ran out of time (${timeoutMs / 1000} s)`)
  let report: Report | undefined
  try {
    report = JSON.parse(ran.out.trim().split('\n').at(-1) ?? '')
  } catch {
    report = undefined
  }
  if (!report || !Array.isArray(report.failed)) {
    // a model's code that throws on import says so on stderr: that is the reason it printed nothing
    const said = (ran.err || ran.out).replace(/\s+/g, ' ').trim().slice(0, 150)
    return fail(`the check printed no result${said ? `: ${said}` : ''}`)
  }
  if (report.failed.length === 0) return { result: 'pass', why: `${CASES.length} of ${CASES.length} cases` }
  const first = report.failed[0]
  return fail(`${report.passed} of ${CASES.length} cases; first: slugify("${first.title}") gave "${first.got}", not "${first.expected}"`.slice(0, 200))
}

/**
 * The check's command under bubblewrap, shaped as plan-limits' sealed() is, with three changes: the one folder is bound back
 * read-only over the throwaway /tmp (a test's folders sit in /tmp, which the tmpfs hides); there is no network at all
 * (--unshare-net, not --share-net, so the model's code reaches no host, loopback included); and the check starts in its
 * own folder and nowhere else.
 */
function sandboxed(bwrap: string, dir: string): string[] {
  return [
    bwrap,
    '--ro-bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--tmpfs',
    '/tmp',
    '--ro-bind',
    dir,
    dir,
    '--unshare-net',
    '--die-with-parent',
    '--chdir',
    dir,
    '--',
    process.execPath,
    'check.mjs',
  ]
}

/**
 * THE CHECK: runs the model's slug.mjs against CASES. The file is copied alone into a folder of its own with the check's
 * script, and only that copy runs, under bubblewrap with no network and a time limit, so the model's code never runs
 * outside the seal. `work` is the exercise folder (README.md and the model's slug.mjs); the check's folder is made beside it.
 */
export async function checkSlug(work: string, bwrap: string, timeoutMs = CHECK_LIMIT_MS): Promise<Verdict> {
  const file = join(work, 'slug.mjs')
  if (!existsSync(file)) return fail('slug.mjs is missing')
  if (statSync(file).size > MAX_SLUG_BYTES) return fail('slug.mjs is too large')
  if (untouched(work)) return fail('It did not change slug.mjs')
  const dir = mkdtempSync(join(dirname(work), 'check-'))
  try {
    copyFileSync(file, join(dir, 'slug.mjs'))
    writeFileSync(join(dir, 'check.mjs'), CHECK_SOURCE)
    return verdictOf(await runLimited(sandboxed(bwrap, dir), { cwd: dir, env: CHECK_ENV, timeoutMs }), timeoutMs)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export interface ModelTestOptions {
  /** how long the model may take to answer (default ANSWER_LIMIT_MS) */
  timeoutMs?: number
  /** the folder the test's folders are made in (default: the system's temporary folder) */
  dir?: string
  /** bubblewrap's path, or null for none (default: found on PATH) */
  bwrap?: string | null
  now?: () => number
}

/**
 * Runs the test for one harness: asks its CLI for the exercise in a folder of its own, then checks what it wrote. The
 * answer of the run is judged first: a provider's refusal or an unanswered run is never a failed test. Both folders are
 * removed whatever happens.
 */
export async function runModelTest(h: Harness, o: ModelTestOptions = {}): Promise<ModelTest> {
  const now = o.now ?? Date.now
  const start = now()
  const done = (result: TestResult, why: string): ModelTest => ({ result, why, ms: now() - start, exercise: EXERCISE_VERSION })
  // the demo world is a fiction of its own: it never runs a real model
  if (process.env.SHEPHERDR_SOURCE === 'demo') return done('no-answer', 'the demo world never tests')
  const a = testArgs(h, PROMPT)
  if (!a) return done('no-answer', `${h.kind} has no one-shot that can run a test`)
  const env = childEnv(h.kind)
  // Bun.which reads the PATH the process started with, not a later change to it: the spawn's own PATH is the one that counts
  if (!Bun.which(a.cmd[0], { PATH: env.PATH })) return done('no-answer', `${a.cmd[0]} isn't installed on this machine`)
  // without the seal the model's code cannot be checked, so the model is not asked either: its allowance is not spent for nothing
  const bwrap = o.bwrap !== undefined ? o.bwrap : Bun.which('bwrap')
  if (!bwrap) return done('no-answer', BUBBLEWRAP_WHY)
  const work = mkdtempSync(join(o.dir ?? tmpdir(), 'shepherdr-model-test-'))
  try {
    writeFileSync(join(work, 'README.md'), README)
    writeFileSync(join(work, 'slug.mjs'), SLUG_TEMPLATE)
    const ran = await runLimited(a.cmd, { cwd: work, env, stdin: a.stdin, timeoutMs: o.timeoutMs ?? ANSWER_LIMIT_MS })
    if (ran.timedOut) return done('no-answer', 'timed out')
    // agy answers in JSON: its status says whether the provider answered, and its words are the response
    const answer = h.kind === 'agy' ? headlessOutcome(ran.out, ran.code) : { ok: ran.code === 0, said: `${ran.out}${ran.err}` }
    const verdict = runVerdict(answer, ran.code, untouched(work)) ?? (await checkSlug(work, bwrap))
    return done(verdict.result, verdict.why)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
