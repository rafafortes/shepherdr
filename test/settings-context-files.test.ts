// tasks.contextFiles and tasks.hostRules, and their per-model texts tasks.contextFilesByModel and tasks.hostRulesByModel, as
// Settings keeps and shows them: declared in Agents, under Tasks; set Everywhere, per machine and per space (the most
// specific wins); checked when saved; listed by shepherdr show; set and unset from the shepherdr command.
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('settings-context')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN

const { CATALOG, CONTEXT_FILES, refuse, Settings } = await import('../server/live/settings.ts')
const { LiveSource } = await import('../server/live/source.ts')

/** a value a test needs: fail with a name rather than tell TypeScript to trust a missing one */
function need<T>(x: T | undefined, why: string): T {
  if (x === undefined) throw new Error(why)
  return x
}

const settings = () => new Settings({ everywhere: {}, machine: {}, spaces: {} })

describe('the rows', () => {
  test('the four are in Agents, under Tasks, in this order; the first is a choice of all, worktree or project defaulting to all', () => {
    const rows = need(
      CATALOG.find((s) => s.name === 'Agents'),
      'the Agents section',
    ).rows
    const files = need(
      rows.find((r) => r.key === 'tasks.contextFiles'),
      'the instruction files row',
    )
    const rules = need(
      rows.find((r) => r.key === 'tasks.hostRules'),
      'the host rules row',
    )
    expect(files).toMatchObject({ group: 'Tasks', value: 'all', options: ['all', 'worktree', 'project'] })
    expect(rules).toMatchObject({ group: 'Tasks', value: '', text: true })
    expect([...CONTEXT_FILES]).toEqual(['all', 'worktree', 'project'])
    // what the hint promises about each CLI is what the code does
    for (const word of ['Claude Code and pi', 'Codex', 'Antigravity', 'OpenCode', 'Project']) expect(files.hint).toContain(word)
    const keys = rows.map((r) => r.key)
    const at = keys.indexOf('tasks.contextFiles')
    expect(keys.slice(at, at + 4)).toEqual(['tasks.contextFiles', 'tasks.contextFilesByModel', 'tasks.hostRules', 'tasks.hostRulesByModel'])
  })

  test('the per-model rows are texts, empty by default, grouped under Tasks, and say what a pattern is and what wins', () => {
    const rows = need(
      CATALOG.find((s) => s.name === 'Agents'),
      'the Agents section',
    ).rows
    for (const key of ['tasks.contextFilesByModel', 'tasks.hostRulesByModel']) {
      const row = need(
        rows.find((r) => r.key === key),
        key,
      )
      expect(row).toMatchObject({ group: 'Tasks', value: '', text: true })
      expect(row.hint).toContain('pi.spark/inkling-2-mini-tf-v3=')
      expect(row.hint).toContain('a model beats its provider')
      expect(row.hint).toContain('backup')
    }
  })
})

describe('reading them', () => {
  test('all and no file until set; worktree only when it says so', () => {
    const s = settings()
    expect(s.contextFiles()).toBe('all')
    expect(s.hostRules()).toBe('')
    s.set('tasks.contextFiles', 'worktree')
    s.set('tasks.hostRules', '/etc/host-rules.md')
    expect(s.contextFiles('any-space')).toBe('worktree')
    expect(s.hostRules('any-space')).toBe('/etc/host-rules.md')
  })

  test('a space’s own value wins over its machine’s, which wins over Everywhere’s; unset goes back up', () => {
    const s = settings()
    s.set('tasks.contextFiles', 'worktree')
    s.set('tasks.contextFiles', 'all', 'machine')
    s.set('tasks.contextFiles', 'worktree', { space: 'one' })
    expect(s.contextFiles()).toBe('all')
    expect(s.contextFiles('one')).toBe('worktree')
    expect(s.contextFiles('two')).toBe('all')
    s.set('tasks.contextFiles', null, 'machine')
    expect(s.contextFiles('two')).toBe('worktree')
    s.set('tasks.hostRules', '/a.md')
    s.set('tasks.hostRules', '/b.md', { space: 'one' })
    expect(s.hostRules('one')).toBe('/b.md')
    expect(s.hostRules('two')).toBe('/a.md')
  })

  test('none, off and default mean no file, so a space can turn off what Everywhere sets', () => {
    const s = settings()
    s.set('tasks.hostRules', '/a.md')
    for (const word of ['none', 'off', 'default', 'None']) {
      expect(s.set('tasks.hostRules', word, { space: 'one' }).ok).toBe(true)
      expect(s.hostRules('one')).toBe('')
    }
    expect(s.hostRules('two')).toBe('/a.md')
  })

  test('a stored word that is none of the three reads as all; project reads as project', () => {
    const s = new Settings({ everywhere: { 'tasks.contextFiles': 'sideways' }, machine: {}, spaces: { one: { 'tasks.contextFiles': 'project' } } })
    expect(s.contextFiles()).toBe('all')
    expect(s.contextFiles('one')).toBe('project')
  })
})

describe('reading them by model', () => {
  const SPARK = 'pi.spark/inkling-2-mini-tf-v3'

  test('without a model key, or with one no entry covers, the plain setting decides, as it always did', () => {
    const s = settings()
    s.set('tasks.contextFiles', 'worktree')
    s.set('tasks.hostRules', '/base.md')
    s.set('tasks.contextFilesByModel', 'claude=project')
    s.set('tasks.hostRulesByModel', 'claude=/claude.md')
    expect(s.contextFiles('sp')).toBe('worktree')
    expect(s.hostRules('sp')).toBe('/base.md')
    expect(s.contextFiles('sp', SPARK)).toBe('worktree')
    expect(s.hostRules('sp', SPARK)).toBe('/base.md')
  })

  test('the model beats its provider, which beats the plain setting; a model with no file beats the plain file', () => {
    const s = settings()
    s.set('tasks.contextFiles', 'all')
    s.set('tasks.hostRules', '/base.md')
    s.set('tasks.contextFilesByModel', `pi.spark=worktree, ${SPARK}=project`)
    s.set('tasks.hostRulesByModel', `pi.spark=/spark.md, ${SPARK}=none`)
    expect(s.contextFiles('sp', SPARK)).toBe('project')
    expect(s.contextFiles('sp', 'pi.spark/qwen3.8-27b')).toBe('worktree')
    expect(s.contextFiles('sp', 'claude/claude-opus-5-5')).toBe('all')
    expect(s.hostRules('sp', SPARK)).toBe('')
    expect(s.hostRules('sp', 'pi.spark/qwen3.8-27b')).toBe('/spark.md')
    expect(s.hostRules('sp', 'claude/claude-opus-5-5')).toBe('/base.md')
  })

  test('an entry can widen as well as narrow: all for one model while the plain setting says project', () => {
    const s = settings()
    s.set('tasks.contextFiles', 'project')
    s.set('tasks.contextFilesByModel', 'claude/claude-opus-5-5=all')
    expect(s.contextFiles('sp', 'claude/claude-opus-5-5')).toBe('all')
    expect(s.contextFiles('sp', 'claude/claude-sonnet-5-5')).toBe('project')
  })

  test('each text is read at the most specific level that sets one, as a whole: a space’s own replaces the machine’s and Everywhere’s', () => {
    const s = settings()
    s.set('tasks.contextFilesByModel', 'claude=project')
    s.set('tasks.contextFilesByModel', 'claude=worktree', 'machine')
    s.set('tasks.contextFilesByModel', 'pi.spark=project', { space: 'one' })
    expect(s.contextFiles(undefined, 'claude/claude-opus-5-5')).toBe('worktree')
    expect(s.contextFiles('two', 'claude/claude-opus-5-5')).toBe('worktree')
    // the space's text has no entry for Claude Code: the plain setting decides there, not the machine's text
    expect(s.contextFiles('one', 'claude/claude-opus-5-5')).toBe('all')
    expect(s.contextFiles('one', SPARK)).toBe('project')
    s.set('tasks.contextFilesByModel', null, 'machine')
    expect(s.contextFiles('two', 'claude/claude-opus-5-5')).toBe('project')
    s.set('tasks.hostRulesByModel', 'claude=/a.md')
    s.set('tasks.hostRulesByModel', 'off', { space: 'one' })
    expect(s.hostRules('two', 'claude/claude-opus-5-5')).toBe('/a.md')
    expect(s.hostRules('one', 'claude/claude-opus-5-5')).toBe('')
  })

  test('the entries of a space, a machine and Everywhere are listed as entries; none while off', () => {
    const s = settings()
    expect(s.contextFilesByModel()).toEqual([])
    expect(s.hostRulesByModel('sp')).toEqual([])
    s.set('tasks.contextFilesByModel', 'pi.spark=project')
    s.set('tasks.hostRulesByModel', 'claude=/a.md')
    expect(s.contextFilesByModel('sp')).toEqual([{ pattern: 'pi.spark', value: 'project' }])
    expect(s.hostRulesByModel()).toEqual([{ pattern: 'claude', value: '/a.md' }])
    s.set('tasks.contextFilesByModel', 'off', { space: 'sp' })
    expect(s.contextFilesByModel('sp')).toEqual([])
  })

  test('a hand-edited text that no longer reads is left out rather than breaking a launch', () => {
    const s = new Settings({ everywhere: { 'tasks.contextFilesByModel': 'pi.spark=sideways', 'tasks.hostRulesByModel': 'claude=rules.md', 'tasks.contextFiles': 'worktree' }, machine: {}, spaces: {} })
    expect(s.contextFilesByModel()).toEqual([])
    expect(s.hostRulesByModel()).toEqual([])
    expect(s.contextFiles('sp', SPARK)).toBe('worktree')
  })
})

describe('saving them', () => {
  test('a choice other than all, worktree or project is refused, with the choices', () => {
    expect(refuse('tasks.contextFiles', 'everything')).toContain('Pick one of: all · worktree · project')
    expect(refuse('tasks.contextFiles', 'worktree')).toBeUndefined()
    expect(refuse('tasks.contextFiles', 'project')).toBeUndefined()
    expect(settings().set('tasks.contextFiles', 'parents').ok).toBe(false)
  })

  test('a host rules path is absolute, or none', () => {
    for (const bad of ['host-rules.md', '~/host-rules.md', './x.md', 'a\0b', `/${'x'.repeat(4100)}`]) expect(refuse('tasks.hostRules', bad)).toContain('absolute path')
    for (const good of ['/etc/host-rules.md', '/home/u/my rules.md', 'none', 'off', '']) expect(refuse('tasks.hostRules', good)).toBeUndefined()
  })

  test('the per-model texts are checked when set: a bad level, a relative path, no =, a repeat; good ones, off and empty pass', () => {
    expect(refuse('tasks.contextFilesByModel', 'pi.spark=sideways')).toContain('needs all, worktree, project')
    expect(refuse('tasks.contextFilesByModel', 'pi.spark')).toContain('is not pattern=value')
    expect(refuse('tasks.contextFilesByModel', 'pi.spark=project, pi.spark=all')).toContain('set twice')
    expect(refuse('tasks.hostRulesByModel', 'pi.spark=rules.md')).toContain('absolute path')
    expect(refuse('tasks.hostRulesByModel', 'pi.spark=~/rules.md')).toContain('absolute path')
    expect(refuse('tasks.hostRulesByModel', 'pi.spark=/a.md, v2.md')).toContain('is not pattern=value')
    for (const good of ['pi.spark/inkling-2-mini-tf-v3=project', 'pi.spark=worktree, claude=all', 'off', 'none', '']) expect(refuse('tasks.contextFilesByModel', good)).toBeUndefined()
    for (const good of ['pi.spark/inkling-2-mini-tf-v3=/home/you/task-safety-rules.md', 'claude=none, pi.spark=/a=b.md', 'off', '']) expect(refuse('tasks.hostRulesByModel', good)).toBeUndefined()
  })

  test('a text that is refused is not written, and one that is good is kept as read: lowercase patterns and levels, a path as written', () => {
    const s = settings()
    expect(s.set('tasks.contextFilesByModel', 'pi.spark=sideways').ok).toBe(false)
    expect(s.contextFilesByModel()).toEqual([])
    expect(s.pick('tasks.contextFilesByModel').from).toBe('default')
    expect(s.set('tasks.contextFilesByModel', ' PI.Spark/Inkling-2 = PROJECT ,Claude=worktree').ok).toBe(true)
    expect(s.get('tasks.contextFilesByModel')).toBe('pi.spark/inkling-2=project, claude=worktree')
    expect(s.set('tasks.hostRulesByModel', 'PI.Spark=/Home/You/Rules.md, claude=NONE').ok).toBe(true)
    expect(s.get('tasks.hostRulesByModel')).toBe('pi.spark=/Home/You/Rules.md, claude=none')
    // off is kept as off, so a space can say it has none of its own
    expect(s.set('tasks.hostRulesByModel', 'OFF', { space: 'one' }).ok).toBe(true)
    expect(s.get('tasks.hostRulesByModel', 'one')).toBe('off')
  })
})

describe('shepherdr show and shepherdr set', () => {
  const src = new LiveSource()
  afterAll(() => src.stop())

  test('show lists them with their value and where it comes from', async () => {
    const out = (await src.cli(['show'], {})).out
    expect(out).toMatch(/tasks\.contextFiles\s+all\s+\(default\)/)
    expect(out).toMatch(/tasks\.hostRules\s+\(default\)/)
    expect(out).toMatch(/tasks\.contextFilesByModel\s+\(default\)/)
    expect(out).toMatch(/tasks\.hostRulesByModel\s+\(default\)/)
    expect((await src.cli(['set', 'tasks.contextFiles', 'worktree'], {})).out).toContain("tasks.contextFiles = worktree (Everywhere's)")
    expect((await src.cli(['set', 'tasks.hostRules', '/etc/host-rules.md'], {})).out).toContain('tasks.hostRules = /etc/host-rules.md')
    const after = (await src.cli(['show'], {})).out
    expect(after).toMatch(/tasks\.contextFiles\s+worktree\s+\(Everywhere\)/)
    expect(after).toMatch(/tasks\.hostRules\s+\/etc\/host-rules\.md\s+\(Everywhere\)/)
  })

  test('set and show the per-model texts, with the examples of the docs; the text is kept lowercase, the path as written', async () => {
    const one = await src.cli(['set', 'tasks.contextFilesByModel', 'pi.spark/inkling-2-mini-tf-v3=project'], {})
    expect(one.code).toBe(0)
    expect(one.out).toContain('tasks.contextFilesByModel = pi.spark/inkling-2-mini-tf-v3=project')
    const two = await src.cli(['set', 'tasks.hostRulesByModel', 'pi.spark/inkling-2-mini-tf-v3=/home/you/task-safety-rules.md'], {})
    expect(two.code).toBe(0)
    expect(two.out).toContain('tasks.hostRulesByModel = pi.spark/inkling-2-mini-tf-v3=/home/you/task-safety-rules.md')
    const shown = (await src.cli(['show'], {})).out
    expect(shown).toMatch(/tasks\.contextFilesByModel\s+pi\.spark\/inkling-2-mini-tf-v3=project\s+\(Everywhere\)/)
    expect(shown).toMatch(/tasks\.hostRulesByModel\s+pi\.spark\/inkling-2-mini-tf-v3=\/home\/you\/task-safety-rules\.md\s+\(Everywhere\)/)
    expect(src.settings.contextFiles(undefined, 'pi.spark/inkling-2-mini-tf-v3')).toBe('project')
    expect(src.settings.hostRules(undefined, 'pi.spark/inkling-2-mini-tf-v3')).toBe('/home/you/task-safety-rules.md')
    // what a bad text says
    const bad = await src.cli(['set', 'tasks.contextFilesByModel', 'pi.spark=everything'], {})
    expect(bad.code).toBe(1)
    expect(bad.out).toContain('needs all, worktree, project')
    const rel = await src.cli(['set', 'tasks.hostRulesByModel', 'pi.spark=rules.md'], {})
    expect(rel.code).toBe(1)
    expect(rel.out).toContain('absolute path')
    for (const key of ['tasks.contextFilesByModel', 'tasks.hostRulesByModel']) await src.cli(['unset', key], {})
    expect(src.settings.contextFilesByModel()).toEqual([])
    expect(src.settings.hostRulesByModel()).toEqual([])
  })

  test('set refuses what is not a choice or an absolute path, and unset goes back to the default', async () => {
    const bad = await src.cli(['set', 'tasks.contextFiles', 'everything'], {})
    expect(bad.code).toBe(1)
    expect(bad.out).toContain('Pick one of: all · worktree · project')
    const rel = await src.cli(['set', 'tasks.hostRules', 'rules.md'], {})
    expect(rel.code).toBe(1)
    expect(rel.out).toContain('absolute path')
    expect((await src.cli(['unset', 'tasks.contextFiles'], {})).out).toContain('tasks.contextFiles')
    expect(src.settings.contextFiles()).toBe('all')
    await src.cli(['unset', 'tasks.hostRules'], {})
    expect(src.settings.hostRules()).toBe('')
  })
})
