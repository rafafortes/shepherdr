// tasks.contextFiles and tasks.hostRules as Settings keeps and shows them: declared in Agents, under Tasks; set Everywhere,
// per machine and per space (the most specific wins); checked when saved; listed by shepherdr show; set and unset from
// the shepherdr command.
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
  test('both are in Agents, under Tasks, and the first is a choice of all or worktree defaulting to all', () => {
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
    expect(files).toMatchObject({ group: 'Tasks', value: 'all', options: ['all', 'worktree'] })
    expect(rules).toMatchObject({ group: 'Tasks', value: '', text: true })
    expect([...CONTEXT_FILES]).toEqual(['all', 'worktree'])
    // what the hint promises about each CLI is what the code does
    for (const word of ['Claude Code and pi', 'Codex', 'Antigravity', 'OpenCode']) expect(files.hint).toContain(word)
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

  test('a stored word that is neither all nor worktree reads as all', () => {
    const s = new Settings({ everywhere: { 'tasks.contextFiles': 'sideways' }, machine: {}, spaces: {} })
    expect(s.contextFiles()).toBe('all')
  })
})

describe('saving them', () => {
  test('a choice other than all or worktree is refused, with the choices', () => {
    expect(refuse('tasks.contextFiles', 'everything')).toContain('Pick one of: all · worktree')
    expect(refuse('tasks.contextFiles', 'worktree')).toBeUndefined()
    expect(settings().set('tasks.contextFiles', 'parents').ok).toBe(false)
  })

  test('a host rules path is absolute, or none', () => {
    for (const bad of ['host-rules.md', '~/host-rules.md', './x.md', 'a\0b', `/${'x'.repeat(4100)}`]) expect(refuse('tasks.hostRules', bad)).toContain('absolute path')
    for (const good of ['/etc/host-rules.md', '/home/u/my rules.md', 'none', 'off', '']) expect(refuse('tasks.hostRules', good)).toBeUndefined()
  })
})

describe('shepherdr show and shepherdr set', () => {
  const src = new LiveSource()
  afterAll(() => src.stop())

  test('show lists both with their value and where it comes from', async () => {
    const out = (await src.cli(['show'], {})).out
    expect(out).toMatch(/tasks\.contextFiles\s+all\s+\(default\)/)
    expect(out).toMatch(/tasks\.hostRules\s+\(default\)/)
    expect((await src.cli(['set', 'tasks.contextFiles', 'worktree'], {})).out).toContain("tasks.contextFiles = worktree (Everywhere's)")
    expect((await src.cli(['set', 'tasks.hostRules', '/etc/host-rules.md'], {})).out).toContain('tasks.hostRules = /etc/host-rules.md')
    const after = (await src.cli(['show'], {})).out
    expect(after).toMatch(/tasks\.contextFiles\s+worktree\s+\(Everywhere\)/)
    expect(after).toMatch(/tasks\.hostRules\s+\/etc\/host-rules\.md\s+\(Everywhere\)/)
  })

  test('set refuses what is not a choice or an absolute path, and unset goes back to the default', async () => {
    const bad = await src.cli(['set', 'tasks.contextFiles', 'everything'], {})
    expect(bad.code).toBe(1)
    expect(bad.out).toContain('Pick one of: all · worktree')
    const rel = await src.cli(['set', 'tasks.hostRules', 'rules.md'], {})
    expect(rel.code).toBe(1)
    expect(rel.out).toContain('absolute path')
    expect((await src.cli(['unset', 'tasks.contextFiles'], {})).out).toContain('tasks.contextFiles')
    expect(src.settings.contextFiles()).toBe('all')
    await src.cli(['unset', 'tasks.hostRules'], {})
    expect(src.settings.hostRules()).toBe('')
  })
})
