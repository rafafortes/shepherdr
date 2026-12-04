// Captured CLI screens: startup trust, MCP consent and approvals must work before a session log exists.
import { describe, expect, spyOn, test } from 'bun:test'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { menuId, menuKeys, parseMenu } from '../server/live/chats.ts'
import { menuFooter, NEW_DIRECTORY } from '../server/live/screen.ts'
import { codexTrust, trustAddedDir, trustWorktree } from '../server/live/trust.ts'
import { tmp } from './tmp.ts'
const screen = (name: string) => readFileSync(join(import.meta.dir, 'fixtures/startup', name + '.txt'), 'utf8')

describe('recorded startup prompts', () => {
  test('Claude folder trust: real order, cursor, and keys', () => {
    const m = parseMenu(screen('claude-trust'))!
    expect(m.choices).toEqual(['No, exit', 'Yes, I trust this folder'])
    expect(m.cursor).toBe(0)
    expect(menuKeys(m, 1)).toEqual(['down', 'enter'])
    expect(m.screen).toContain('/scratchpad/fresh3')
  })
  test('Claude MCP approval: no question mark and a safe default', () => {
    const m = parseMenu(screen('claude-mcp'))!
    expect(m.title).toContain('New MCP server found in this project: probe')
    expect(m.choices).toEqual(['Use this MCP server', 'Use this and all future MCP servers in this project', 'Continue without using this MCP server'])
    expect(m.cursor).toBe(2)
    expect(menuKeys(m, 0)).toEqual(['up', 'up', 'enter'])
  })
  test('Claude multi-server MCP consent toggles precisely the chosen servers, then submits', () => {
    const m = parseMenu(screen('claude-mcp-multi'))!
    expect(m.multi).toBe(true)
    expect(m.choices).toEqual(['proof-one', 'proof-two'])
    expect(m.selected).toEqual([0, 1])
    const toggled = parseMenu(screen('claude-mcp-multi').replace('[✔] proof-one', '[ ] proof-one'))!
    expect(menuId('c', toggled)).toBe(menuId('c', m))
    expect(menuKeys(m, 1, [1])).toEqual(['space', 'down', 'down', 'enter'])
    expect(menuKeys(m, -1, [])).toEqual(['escape'])
    expect(menuKeys(m, 9, [9])).toBeUndefined()
  })
  test('Codex folder trust', () => {
    const m = parseMenu(screen('codex-trust'))!
    expect(m.title).toBe('Trust this folder?')
    expect(m.choices).toEqual(['Trust and continue', 'Back to Agent Command Center'])
    expect(menuKeys(m, 0)).toEqual(['enter'])
  })
  test('pi project trust: wording (from pi source) and the arrow cursor its selector draws', () => {
    const raw = screen('pi-trust')
    expect(menuFooter(raw)).toBe(true)
    const m = parseMenu(raw)
    expect(m).not.toBeNull()
    if (!m) return
    // the prompt and its five options are pi's own (core/project-trust.js formatProjectTrustPrompt and
    // core/trust-manager.js getProjectTrustOptions with includeSessionOnly)
    expect(m.title).toBe('Trust project folder?')
    expect(m.screen).toContain('This allows pi to load .pi settings and resources, install missing project packages, and execute')
    expect(m.screen).toContain('project extensions.')
    expect(m.choices).toEqual(['Trust', 'Trust parent folder (/work)', 'Trust (this session only)', 'Do not trust', 'Do not trust (this session only)'])
    // pi draws its cursor with U+2192; the card still reads and presses the menu, not a wall of text
    expect(m.cursor).toBe(0)
    expect(menuKeys(m, 0)).toEqual(['enter'])
    expect(menuKeys(m, 1)).toEqual(['down', 'enter'])
  })
  test('generic arrow and y/n menus; ordinary input is not a menu', () => {
    expect(parseMenu('Choose provider\n❯ Local\n  Hosted\nEnter to select · ↑/↓ to navigate')?.choices).toEqual(['Local', 'Hosted'])
    expect(parseMenu('Choose\n❯ Allow once\n  Allow always\n  Cancel\nEnter to confirm')?.choices).toEqual(['Allow once', 'Allow always', 'Cancel'])
    const yn = parseMenu('Allow this tool? [y/N]')!
    expect(menuKeys(yn, 1)).toEqual(['n', 'enter'])
    expect(parseMenu('❯ Try fixing a bug\n  permissions on')).toBeNull()
    // pi's U+2192 is a cursor only in a menu with a footer: an arrow-drawn list without one is still not a menu
    expect(parseMenu('→ first item\n  second item\nSome words here')).toBeNull()
    expect(menuKeys(yn, -1)).toBeUndefined()
    expect(menuKeys(yn, 12)).toBeUndefined()
  })
  test('a changed permission gets a new identity; a cursor move does not', () => {
    const m = parseMenu('Allow? [y/n]')!
    expect(menuId('c', m)).toBe(menuId('c', { ...m, cursor: 1 }))
    expect(menuId('c', m)).not.toBe(menuId('c', { ...m, screen: 'Delete files? [y/n]' }))
  })
})

describe('trust only the task folder, preserving settings', () => {
  test('Codex retains comments, other projects and preferences', () => {
    const original = '# keep\nmodel = "example"\n[projects."/other"]\ntrust_level = "untrusted"\n'
    const once = codexTrust(original, '/task')
    expect(codexTrust(once, '/task')).toBe(once)
    expect(once).toContain(original.trim())
    expect((Bun.TOML.parse(once) as Record<string, unknown>).projects).toEqual({ '/other': { trust_level: 'untrusted' }, '/task': { trust_level: 'trusted' } })
    expect((Bun.TOML.parse(codexTrust("[projects.'/task']\ntrust_level = 'untrusted'\n[other]\nvalue=1\n", '/task')) as Record<string, unknown>).other).toEqual({ value: 1 })
    expect(() => codexTrust('bad = [', '/task')).toThrow()
    expect(() => codexTrust('projects = { "/other" = { trust_level = "untrusted" } }', '/task')).toThrow()
  })
  test('Claude retains project permissions and never approves MCP servers', () => {
    const dir = tmp('startup')
    writeFileSync(
      join(dir, '.claude.json'),
      JSON.stringify({ preference: true, projects: { [dir]: { allowedTools: ['Read'], hasTrustDialogAccepted: false }, '/other': { hasTrustDialogAccepted: false } } }),
    )
    trustWorktree(dir, 'claude', { CLAUDE_CONFIG_DIR: dir })
    const config = JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8'))
    expect(config.preference).toBe(true)
    expect(config.projects[dir]).toEqual({ allowedTools: ['Read'], hasTrustDialogAccepted: true })
    expect(config.projects['/other'].hasTrustDialogAccepted).toBe(false)
  })
  test('a folder it cannot resolve leaves the config alone and says why', () => {
    const dir = tmp('startup-trust-missing')
    const file = join(dir, '.claude.json')
    const before = '{"preference":true}\n'
    writeFileSync(file, before)
    const warned: string[] = []
    const warn = spyOn(console, 'warn').mockImplementation((...words: unknown[]) => void warned.push(words.map(String).join(' ')))
    try {
      trustWorktree(join(dir, 'gone'), 'claude', { CLAUDE_CONFIG_DIR: dir })
    } finally {
      warn.mockRestore()
    }
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(warned.join('\n')).toContain('could not trust task worktree')
  })
})

describe('a folder Shepherdr adds to a Claude Code session (trustAddedDir)', () => {
  /** the screen Claude Code 2.1.336 stops a start at for a folder its config never trusted (WEB-225) */
  const NEW_DIR = screen('claude-new-directory')

  test('the folder is trusted in the config the CLI runs with, atomically, keeping what the config holds', () => {
    const config = tmp('startup-added')
    const root = tmp('startup-added-root')
    writeFileSync(join(config, '.claude.json'), JSON.stringify({ preference: true, projects: { '/other': { hasTrustDialogAccepted: false } } }))
    trustAddedDir(root, 'claude', { CLAUDE_CONFIG_DIR: config })
    const after = JSON.parse(readFileSync(join(config, '.claude.json'), 'utf8'))
    expect(after.preference).toBe(true)
    expect(after.projects[root]).toEqual({ hasTrustDialogAccepted: true })
    expect(after.projects['/other'].hasTrustDialogAccepted).toBe(false)
    expect(readdirSync(config).filter((f) => f.includes('.shepherdr-'))).toEqual([])
  })

  test("an account's folder is trusted in that account's own config and never in another one", () => {
    const work = tmp('startup-added-work')
    const main = tmp('startup-added-main')
    const root = tmp('startup-added-root-two')
    writeFileSync(join(main, '.claude.json'), '{"preference":true}\n')
    trustAddedDir(root, 'claude', { CLAUDE_CONFIG_DIR: work })
    expect(JSON.parse(readFileSync(join(work, '.claude.json'), 'utf8')).projects[root].hasTrustDialogAccepted).toBe(true)
    expect(readFileSync(join(main, '.claude.json'), 'utf8')).toBe('{"preference":true}\n')
  })

  for (const kind of ['codex', 'pi', 'opencode', 'agy']) {
    test(`${kind}: has no such screen and is given no folder: nothing is written`, () => {
      const config = tmp(`startup-added-${kind}`)
      const root = tmp(`startup-added-root-${kind}`)
      trustAddedDir(root, kind, { CLAUDE_CONFIG_DIR: config, CODEX_HOME: config })
      expect(readdirSync(config)).toEqual([])
    })
  }

  test('a folder it cannot resolve leaves the config alone and says why', () => {
    const config = tmp('startup-added-missing')
    writeFileSync(join(config, '.claude.json'), '{"preference":true}\n')
    const warned: string[] = []
    const warn = spyOn(console, 'warn').mockImplementation((...words: unknown[]) => void warned.push(words.map(String).join(' ')))
    try {
      trustAddedDir(join(config, 'gone'), 'claude', { CLAUDE_CONFIG_DIR: config })
    } finally {
      warn.mockRestore()
    }
    expect(readFileSync(join(config, '.claude.json'), 'utf8')).toBe('{"preference":true}\n')
    expect(warned.join('\n')).toContain('could not trust added folder')
  })

  test('its screen is read as a menu of its own: titled for the folder question, No first, Yes reached by its keys', () => {
    const m = parseMenu(NEW_DIR)
    if (!m) throw new Error('the new-directory screen is no menu')
    expect(m.choices).toEqual(['No, start without it', 'Yes, add it'])
    expect(m.cursor).toBe(0)
    expect(m.title).toContain('Is this a directory you created or one you trust?')
    // never a bare Enter: the card answers by moving to Yes first
    expect(menuKeys(m, 1)).toEqual(['down', 'enter'])
  })

  test('the screen is told by every wording Claude Code has had for it', () => {
    for (const words of ["This session hasn't worked here before", 'Adding a new directory: /x', 'Now in a new directory', 'Moving to a new directory']) expect(NEW_DIRECTORY.test(words)).toBe(true)
    expect(NEW_DIRECTORY.test('Trust this folder? Yes, I trust this folder')).toBe(false)
  })
})
