// The model test: each CLI's one-shot, the check of what a model wrote (alone, and under the seal), and the run's own
// words: a provider's refusal is never a failed test. The CLIs are fakes on PATH: no test calls a real model.
import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { CASES, checkSlug, EXERCISE_VERSION, MAX_SLUG_BYTES, PROMPT, README, runModelTest, SLUG_TEMPLATE, testArgs } from '../server/live/model-test.ts'
import { tmp } from './tmp.ts'

/** bubblewrap, found on PATH: the check runs under it, and a missing one makes every check below fail to start */
const BWRAP = Bun.which('bwrap') ?? ''
/** whether bubblewrap can start a sandbox with no network here: only then does the sandbox test run */
const SANDBOX = BWRAP !== '' && Bun.spawnSync([BWRAP, '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-net', '--', 'true']).exitCode === 0

/** a correct slugify: the check must pass it, and the three wrong ones below must each fail with the reason their bug gives */
const REFERENCE = [
  'export function slugify(title) {',
  "  const slug = title.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')",
  "  return slug.slice(0, 30).replace(/-+$/, '')",
  '}',
  '',
].join('\n')
const IGNORES_AMPERSAND = REFERENCE.replace(".replace(/&/g, ' and ')", '')
const NO_CUT = REFERENCE.replace("return slug.slice(0, 30).replace(/-+$/, '')", 'return slug')
const THROWS = ['// a first attempt, not written yet', 'export function slugify(title) {', "  throw new Error('not yet')", '}', ''].join('\n')
const PASSED = `${CASES.length} of ${CASES.length} cases`

/** an exercise folder as the test leaves it: the spec, and `slug` as the model's slug.mjs when one is given */
function exercise(slug?: string): string {
  const dir = tmp('model-test-work')
  writeFileSync(join(dir, 'README.md'), README)
  if (slug !== undefined) writeFileSync(join(dir, 'slug.mjs'), slug)
  return dir
}

describe("each CLI's one-shot", () => {
  test('claude: the file tools only, restricted, no session, no MCP servers, edits accepted, the prompt on stdin', () => {
    const cmd = [
      'claude',
      '-p',
      '--no-session-persistence',
      '--strict-mcp-config',
      '--restricted',
      '--disable-slash-commands',
      '--tools',
      'Read,Edit,Write,Glob,Grep',
      '--allowedTools',
      'Read,Edit,Write,Glob,Grep',
      '--disallowedTools',
      'Bash,WebFetch,WebSearch,Task,NotebookEdit',
      '--permission-mode',
      'acceptEdits',
    ]
    expect(testArgs({ kind: 'claude', model: 'claude-opus-5-5', effort: 'high' }, PROMPT)).toEqual({ cmd: [...cmd, '--model', 'claude-opus-5-5', '--effort', 'high'], stdin: PROMPT })
    expect(testArgs({ kind: 'claude' }, PROMPT)).toEqual({ cmd, stdin: PROMPT })
  })

  test('pi: the file tools only, no session, no MCP servers, no skills or context files, the prompt last', () => {
    const cmd = ['pi', '-p', '--no-session', '--no-mcp', '--no-skills', '--no-context-files', '--tools', 'read,write,edit,ls,grep,find']
    expect(testArgs({ kind: 'pi', model: 'openrouter/acme/free', effort: 'high' }, PROMPT)).toEqual({
      cmd: [...cmd, '--model', 'openrouter/acme/free', '--thinking', 'high', PROMPT],
    })
    expect(testArgs({ kind: 'pi' }, PROMPT)).toEqual({ cmd: [...cmd, PROMPT] })
  })

  test('codex: the workspace sandbox, not the read-only one of the advisor (not run on this machine: codex is not installed)', () => {
    expect(testArgs({ kind: 'codex', model: 'gpt-x', effort: 'high' }, PROMPT)).toEqual({
      cmd: ['codex', 'exec', '--sandbox', 'workspace-write', '--skip-git-repo-check', '--model', 'gpt-x', PROMPT],
    })
    expect(testArgs({ kind: 'codex' }, PROMPT)).toEqual({ cmd: ['codex', 'exec', '--sandbox', 'workspace-write', '--skip-git-repo-check', PROMPT] })
  })

  test("opencode: a standalone run of its default agent, the effort in the model's id (OpenCode has no flag that keeps its shell out)", () => {
    const cmd = ['opencode', 'run', '--standalone', '--title', 'shepherdr-model-test']
    expect(testArgs({ kind: 'opencode', model: 'opencode-go/x', effort: 'high' }, PROMPT)).toEqual({ cmd: [...cmd, '-m', 'opencode-go/x#high', PROMPT] })
    expect(testArgs({ kind: 'opencode' }, PROMPT)).toEqual({ cmd: [...cmd, PROMPT] })
  })

  test('agy: the advisor run without its plan mode, JSON out, its web and MCP tools denied and its writes allowed', () => {
    const settings = JSON.stringify({ permissions: { deny: ['read_url(*)', 'execute_url(*)', 'download_url(*)', 'mcp(*)'] } })
    const cmd = ['agy', '-p', PROMPT]
    const tail = ['--output-format', 'json', '--dangerously-skip-permissions', '--settings', settings]
    expect(testArgs({ kind: 'agy', model: 'gemini-3.8-flash', effort: 'low' }, PROMPT)).toEqual({ cmd: [...cmd, '--model', 'gemini-3.8-flash', ...tail] })
    expect(testArgs({ kind: 'agy' }, PROMPT)).toEqual({ cmd: [...cmd, ...tail] })
  })

  test('nothing for a kind Shepherdr has no one-shot for', () => {
    expect(testArgs({ kind: 'cline' }, PROMPT)).toBeUndefined()
  })
})

describe('the check', () => {
  test('a correct slugify passes every case', async () => {
    expect(await checkSlug(exercise(REFERENCE), BWRAP)).toEqual({ result: 'pass', why: PASSED })
  })

  test('a slugify that ignores the ampersand fails on the first case that has one', async () => {
    expect(await checkSlug(exercise(IGNORES_AMPERSAND), BWRAP)).toEqual({
      result: 'fail',
      why: `${CASES.length - 2} of ${CASES.length} cases; first: slugify("Tom & Jerry") gave "tom-jerry", not "tom-and-jerry"`,
    })
  })

  test('a slugify that never cuts at 30 fails on the first long title', async () => {
    expect(await checkSlug(exercise(NO_CUT), BWRAP)).toEqual({
      result: 'fail',
      why: `${CASES.length - 3} of ${CASES.length} cases; first: slugify("The quick brown fox jumps over the lazy dog") gave "the-quick-brown-fox-jumps-over-the-lazy-dog", not "the-quick-brown-fox-jumps-over"`,
    })
  })

  test('a slugify that throws fails every case, with the error as what it gave', async () => {
    expect(await checkSlug(exercise(THROWS), BWRAP)).toEqual({
      result: 'fail',
      why: `0 of ${CASES.length} cases; first: slugify("Hello World") gave "throws: not yet", not "hello-world"`,
    })
  })

  test('a slug.mjs left as the exercise gave it is no answer', async () => {
    expect(await checkSlug(exercise(SLUG_TEMPLATE), BWRAP)).toEqual({ result: 'fail', why: 'It did not change slug.mjs' })
  })

  test('a slug.mjs that is gone is a failed test, not a crash', async () => {
    expect(await checkSlug(exercise(), BWRAP)).toEqual({ result: 'fail', why: 'slug.mjs is missing' })
  })

  test('a slug.mjs over the size limit is never read into the check', async () => {
    expect(await checkSlug(exercise('x'.repeat(MAX_SLUG_BYTES + 1)), BWRAP)).toEqual({ result: 'fail', why: 'slug.mjs is too large' })
  })

  test('a slug.mjs that does not load says why it printed no result', async () => {
    const r = await checkSlug(exercise('export function slugify(title) {'), BWRAP)
    expect(r.result).toBe('fail')
    expect(r.why).toMatch(/^the check printed no result: /)
  })

  test('a slugify that loops is cut off at the check limit', async () => {
    expect(await checkSlug(exercise('export function slugify(title) {\n  while (true) {}\n}\n'), BWRAP, 1500)).toEqual({
      result: 'fail',
      why: 'the check ran out of time (1.5 s)',
    })
  })

  test.skipIf(!SANDBOX)('the code runs with no network, and cannot write outside its own folder', async () => {
    // the model's code tries both: a file in a folder of the host's, and a connection to a server on this machine
    const outside = join(tmp('model-test-escape'), 'escaped.txt')
    let connections = 0
    const server = createServer((s) => {
      connections++
      s.end()
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    const port = (server.address() as AddressInfo).port
    try {
      const attempt = [
        `try { writeFileSync(${JSON.stringify(outside)}, 'escaped') } catch { /* refused: the sandbox has no such folder */ }`,
        `connect(${port}, '127.0.0.1').on('error', () => {})`,
      ].join('\n  ')
      const slug = `import { writeFileSync } from 'node:fs'\nimport { connect } from 'node:net'\n${REFERENCE.replace('export function slugify(title) {', `export function slugify(title) {\n  ${attempt}`)}`
      // the cases still run: the escape attempts end in the same verdict as a correct answer
      expect(await checkSlug(exercise(slug), BWRAP)).toEqual({ result: 'pass', why: PASSED })
      expect(existsSync(outside)).toBe(false)
      expect(connections).toBe(0)
    } finally {
      server.close()
    }
  })
})

describe('the run', () => {
  const savedPath = process.env.PATH
  const savedSource = process.env.SHEPHERDR_SOURCE

  afterEach(() => {
    process.env.PATH = savedPath
    if (savedSource === undefined) delete process.env.SHEPHERDR_SOURCE
    else process.env.SHEPHERDR_SOURCE = savedSource
  })

  /** a fake CLI first on PATH: `body` is its shell script after the shebang, and `files` sit beside it, found through $0 */
  function fake(name: string, body: string, files: Record<string, string> = {}): string {
    const dir = tmp(`model-test-${name}`)
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text)
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(dir, name), 0o755)
    process.env.PATH = `${dir}:${savedPath}`
    return dir
  }

  test('a correct answer passes; the folder the model worked in held the spec, and nothing of it is left', async () => {
    const bin = fake('pi', 'test -f README.md || exit 3\ncp README.md "$(dirname "$0")/seen-readme.md"\ncp "$(dirname "$0")/answer.mjs" slug.mjs\necho DONE', { 'answer.mjs': REFERENCE })
    const base = tmp('model-test-base')
    const t = await runModelTest({ kind: 'pi', model: 'openrouter/acme/free' }, { bwrap: BWRAP, dir: base })
    expect(t).toEqual({ result: 'pass', why: PASSED, ms: expect.any(Number), exercise: EXERCISE_VERSION })
    expect(readFileSync(join(bin, 'seen-readme.md'), 'utf8')).toBe(README)
    expect(readdirSync(base)).toEqual([])
  })

  test('a wrong answer fails with the case it fails first', async () => {
    fake('pi', 'cp "$(dirname "$0")/answer.mjs" slug.mjs\necho DONE', { 'answer.mjs': IGNORES_AMPERSAND })
    const t = await runModelTest({ kind: 'pi' }, { bwrap: BWRAP, dir: tmp('model-test-base') })
    expect(t.result).toBe('fail')
    expect(t.why).toBe(`${CASES.length - 2} of ${CASES.length} cases; first: slugify("Tom & Jerry") gave "tom-jerry", not "tom-and-jerry"`)
  })

  test('an answer that changes nothing is a failed test', async () => {
    fake('pi', 'echo DONE')
    expect(await runModelTest({ kind: 'pi' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({
      result: 'fail',
      why: 'It did not change slug.mjs',
    })
  })

  test('a model that is not there is unavailable, not failed', async () => {
    fake('pi', "printf '%s\\n' 'Upstream request failed: Model is unavailable.' >&2\nexit 1")
    expect(await runModelTest({ kind: 'pi' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({ result: 'unavailable', why: 'Model not available' })
  })

  test('an allowance that ran out is no answer, and no failed test', async () => {
    fake('pi', 'cat "$(dirname "$0")/words.txt" >&2\nexit 1', { 'words.txt': "You've hit your limit · resets 5pm\n" })
    const t = await runModelTest({ kind: 'pi' }, { bwrap: BWRAP, dir: tmp('model-test-base') })
    expect(t.result).toBe('no-answer')
    expect(t.why).toMatch(/^Out of allowance/)
  })

  test('a run that fails with words no provider error names is no answer, with its first words', async () => {
    fake('pi', "echo 'something odd happened' >&2\nexit 2")
    expect(await runModelTest({ kind: 'pi' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({ result: 'no-answer', why: 'something odd happened' })
  })

  test('a run that fails in silence says what it exited with', async () => {
    fake('pi', 'exit 5')
    expect(await runModelTest({ kind: 'pi' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({ result: 'no-answer', why: 'exited with status 5' })
  })

  test('a run past its time limit is no answer, and its process is killed', async () => {
    fake('pi', 'sleep 5')
    expect(await runModelTest({ kind: 'pi' }, { bwrap: BWRAP, dir: tmp('model-test-base'), timeoutMs: 300 })).toMatchObject({
      result: 'no-answer',
      why: 'timed out',
    })
  })

  test('a grandchild that leaves the group and keeps the pipes open does not hold the test past its limit', async () => {
    fake('pi', 'setsid sleep 3 &\necho DONE')
    expect(await runModelTest({ kind: 'pi' }, { bwrap: BWRAP, dir: tmp('model-test-base'), timeoutMs: 300 })).toMatchObject({
      result: 'no-answer',
      why: 'timed out',
    })
  })

  test('a CLI that is not installed is no answer', async () => {
    process.env.PATH = tmp('model-test-nothing')
    expect(await runModelTest({ kind: 'pi' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({
      result: 'no-answer',
      why: "pi isn't installed on this machine",
    })
  })

  test('a CLI found on PATH that cannot start is no answer, with the error’s words, and leaves no folder behind', async () => {
    // Bun finds the file on PATH and cannot spawn it: its interpreter line names a program that is not there
    const bin = tmp('model-test-broken')
    writeFileSync(join(bin, 'pi'), '#!/nonexistent/interpreter\necho DONE\n')
    chmodSync(join(bin, 'pi'), 0o755)
    process.env.PATH = `${bin}:${savedPath}`
    const base = tmp('model-test-base')
    // the check is never reached: a truthy bubblewrap only gets past the refusal that comes before the spawn
    expect(await runModelTest({ kind: 'pi' }, { bwrap: 'bwrap', dir: base })).toMatchObject({
      result: 'no-answer',
      why: "ENOENT: no such file or directory, posix_spawn 'pi'",
    })
    expect(readdirSync(base)).toEqual([])
  })

  test('without bubblewrap nothing is run: the model is not asked and its code is not checked', async () => {
    const bin = fake('pi', 'touch "$(dirname "$0")/ran"\necho DONE')
    expect(await runModelTest({ kind: 'pi' }, { bwrap: null, dir: tmp('model-test-base') })).toMatchObject({
      result: 'no-answer',
      why: "Needs bubblewrap (bwrap) to run a model's code safely.",
    })
    expect(existsSync(join(bin, 'ran'))).toBe(false)
  })

  test('the demo world never tests', async () => {
    process.env.SHEPHERDR_SOURCE = 'demo'
    expect(await runModelTest({ kind: 'pi' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({
      result: 'no-answer',
      why: 'the demo world never tests',
    })
  })

  test('a kind with no one-shot is no answer', async () => {
    expect(await runModelTest({ kind: 'cline' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({
      result: 'no-answer',
      why: 'cline has no one-shot that can run a test',
    })
  })

  test("Claude Code takes the prompt on stdin: its fake reads it there and answers with the file's words", async () => {
    fake('claude', 'prompt=$(cat)\ncase "$prompt" in *"Read README.md"*) ;; *) exit 2 ;; esac\ncp "$(dirname "$0")/answer.mjs" slug.mjs\necho DONE', { 'answer.mjs': REFERENCE })
    expect(await runModelTest({ kind: 'claude', model: 'claude-opus-5-5' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({ result: 'pass', why: PASSED })
  })

  test('OpenCode gets its arguments last-word, with the effort in the model id; its fake records them', async () => {
    const bin = fake('opencode', 'printf "%s\\n" "$@" > "$(dirname "$0")/args.txt"\ncp "$(dirname "$0")/answer.mjs" slug.mjs\necho DONE', { 'answer.mjs': REFERENCE })
    expect(await runModelTest({ kind: 'opencode', model: 'opencode-go/x', effort: 'high' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({
      result: 'pass',
      why: PASSED,
    })
    const args = readFileSync(join(bin, 'args.txt'), 'utf8').split('\n')
    expect(args).toContain('--standalone')
    expect(args).toContain('opencode-go/x#high')
  })

  test('agy answers in JSON: a SUCCESS with the file written passes', async () => {
    fake('agy', 'cp "$(dirname "$0")/answer.mjs" slug.mjs\necho \'{"status":"SUCCESS","response":"DONE","conversation_id":"model-test-pass"}\'', {
      'answer.mjs': REFERENCE,
    })
    expect(await runModelTest({ kind: 'agy' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({ result: 'pass', why: PASSED })
  })

  test('agy with a model that is not there is unavailable', async () => {
    fake('agy', 'echo \'{"status":"ERROR","error":"invalid model selection"}\'\nexit 1')
    expect(await runModelTest({ kind: 'agy' }, { bwrap: BWRAP, dir: tmp('model-test-base') })).toMatchObject({ result: 'unavailable', why: 'Model not available' })
  })
})
