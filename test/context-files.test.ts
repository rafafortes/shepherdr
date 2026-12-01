// What a task agent kept to its worktree's instruction files (tasks.contextFiles = worktree) is told to leave out, and
// what is put back: the folders above a worktree, Claude Code's exclusion list (its user memory never in it), the
// instruction files pi keeps in its appended prompt, and the host rules file.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

const { claudeConfigDir, claudeExcludes, foldersAbove, globSafe, hostRulesPrompt, hostRulesText, piAgentDir, piContext } = await import('../server/live/context-files.ts')

const file = (path: string, text: string) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
  return path
}

describe('the folders above a worktree', () => {
  test('from its parent up to the root, nearest first, and none above the root', () => {
    expect(foldersAbove('/home/u/.herdr/worktrees/space/task')).toEqual(['/home/u/.herdr/worktrees/space', '/home/u/.herdr/worktrees', '/home/u/.herdr', '/home/u', '/home', '/'])
    expect(foldersAbove('/work')).toEqual(['/'])
    expect(foldersAbove('/')).toEqual([])
  })

  test('a character a glob would read is written as a one-character class, so the path matches itself', () => {
    expect(globSafe('/a/b')).toBe('/a/b')
    expect(globSafe('/a/[x]/(y)/{z}/w*?')).toBe('/a/[[]x[]]/[(]y[)]/[{]z[}]/w[*][?]')
  })
})

describe('Claude Code’s exclusion list', () => {
  test('every instruction file a folder above can hold, in both names, and never the worktree’s own', () => {
    const list = claudeExcludes('/home/u/wt/task', '/cfg/claude')
    for (const dir of ['/home/u/wt', '/home/u', '/home']) {
      for (const f of ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude/AGENTS.md', '.claude/rules/**']) expect(list).toContain(`${dir}/${f}`)
    }
    // the root has files too, written without a doubled slash
    expect(list).toContain('/CLAUDE.md')
    expect(list).toContain('/.claude/rules/**')
    expect(list.some((p) => p.startsWith('/home/u/wt/task/'))).toBe(false)
    expect(new Set(list).size).toBe(list.length)
  })

  test('the config folder is a folder’s .claude: its user memory and rules are not listed, the rest of that folder is', () => {
    const list = claudeExcludes('/home/u/wt/task', '/home/u/.claude')
    expect(list).not.toContain('/home/u/.claude/CLAUDE.md')
    expect(list).not.toContain('/home/u/.claude/AGENTS.md')
    expect(list).not.toContain('/home/u/.claude/rules/**')
    expect(list).toContain('/home/u/CLAUDE.md')
    expect(list).toContain('/home/u/AGENTS.md')
    expect(list).toContain('/home/u/CLAUDE.local.md')
    // another folder's .claude is not the config folder
    expect(list).toContain('/home/.claude/CLAUDE.md')
  })

  test('a worktree behind a link lists the folders above where it really is too', () => {
    const real = tmp('ctx-real')
    const target = join(real, 'a', 'b')
    mkdirSync(target, { recursive: true })
    const links = tmp('ctx-links')
    const link = join(links, 'wt')
    symlinkSync(target, link)
    const list = claudeExcludes(link, '/cfg')
    expect(list).toContain(`${links}/CLAUDE.md`)
    expect(list).toContain(`${join(real, 'a')}/CLAUDE.md`)
    expect(list).toContain(`${real}/AGENTS.md`)
  })

  test('a folder name a glob would read still matches itself', () => {
    expect(claudeExcludes('/srv/[team]/wt/task', '/cfg')).toContain('/srv/[[]team[]]/CLAUDE.md')
  })
})

describe('where each CLI keeps its user-level folder', () => {
  const env = { ...process.env }
  afterEach(() => {
    for (const k of ['CLAUDE_CONFIG_DIR', 'PI_CODING_AGENT_DIR']) {
      if (env[k] === undefined) delete process.env[k]
      else process.env[k] = env[k]
    }
  })

  test('Claude Code: the agent’s own environment, then this server’s, then .claude in the home folder', () => {
    delete process.env.CLAUDE_CONFIG_DIR
    expect(claudeConfigDir()).toEndWith('/.claude')
    process.env.CLAUDE_CONFIG_DIR = '/cfg/server'
    expect(claudeConfigDir()).toBe('/cfg/server')
    expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: '/cfg/agent' })).toBe('/cfg/agent')
  })

  test('pi: PI_CODING_AGENT_DIR with a leading ~ read as the home folder, else .pi/agent', () => {
    delete process.env.PI_CODING_AGENT_DIR
    expect(piAgentDir()).toEndWith('/.pi/agent')
    process.env.PI_CODING_AGENT_DIR = '/cfg/pi'
    expect(piAgentDir()).toBe('/cfg/pi')
    expect(piAgentDir({ PI_CODING_AGENT_DIR: '~/own-pi' })).toEndWith('/own-pi')
    expect(piAgentDir({ PI_CODING_AGENT_DIR: '~/own-pi' })).not.toStartWith('~')
    expect(piAgentDir({ PI_CODING_AGENT_DIR: '~' })).not.toBe('~')
  })
})

describe('the instruction files pi keeps', () => {
  test('its agent directory’s file, then the worktree’s own, each under its path', () => {
    const agent = tmp('ctx-pi-agent')
    const wt = tmp('ctx-pi-wt')
    file(join(agent, 'AGENTS.md'), 'User-level rule.\n')
    file(join(wt, 'AGENTS.md'), '﻿Repository rule.\n')
    const text = piContext(wt, agent)
    expect(text).toStartWith('# Project context')
    expect(text).toContain(`## ${join(agent, 'AGENTS.md')}\n\nUser-level rule.`)
    expect(text).toContain(`## ${join(wt, 'AGENTS.md')}\n\nRepository rule.`)
    expect(text).not.toContain('﻿')
    expect(text.indexOf('User-level rule.')).toBeLessThan(text.indexOf('Repository rule.'))
  })

  test('one file a folder, by pi’s own order: AGENTS.override.md, AGENTS.md, then CLAUDE.md', () => {
    const wt = tmp('ctx-pi-order')
    file(join(wt, 'CLAUDE.md'), 'from claude')
    expect(piContext(wt, join(wt, 'none'))).toContain('from claude')
    file(join(wt, 'AGENTS.md'), 'from agents')
    expect(piContext(wt, join(wt, 'none'))).toContain('from agents')
    expect(piContext(wt, join(wt, 'none'))).not.toContain('from claude')
    file(join(wt, 'AGENTS.override.md'), 'from override')
    const text = piContext(wt, join(wt, 'none'))
    expect(text).toContain('from override')
    expect(text).not.toContain('from agents')
  })

  test('a folder that has a directory by that name, or nothing, gives nothing; with no file at all the text is empty', () => {
    const wt = tmp('ctx-pi-none')
    mkdirSync(join(wt, 'AGENTS.md'))
    expect(piContext(wt, join(wt, 'no-agent-dir'))).toBe('')
  })
})

describe('the host rules file', () => {
  const logged: string[] = []
  const spy = () => spyOn(console, 'error').mockImplementation(((m: string) => void logged.push(m)) as never)
  afterEach(() => void logged.splice(0))

  test('no path, no text, no log line', () => {
    const e = spy()
    try {
      expect(hostRulesText('')).toBe('')
      expect(logged).toEqual([])
    } finally {
      e.mockRestore()
    }
  })

  test('the text of the file, trimmed and without a byte order mark', () => {
    const path = file(join(tmp('ctx-rules'), 'rules.md'), '﻿\n## Rules\nKeep it short.\n\n')
    expect(hostRulesText(path)).toBe('## Rules\nKeep it short.')
  })

  test('a file that is missing, a directory or empty is logged once and gives no text', () => {
    const dir = tmp('ctx-rules-bad')
    const empty = file(join(dir, 'empty.md'), ' \n')
    const e = spy()
    try {
      expect(hostRulesText(join(dir, 'missing.md'))).toBe('')
      expect(logged).toHaveLength(1)
      expect(logged[0]).toContain('could not read the host rules file')
      expect(logged[0]).toContain('missing.md')
      expect(hostRulesText(dir)).toBe('')
      expect(logged).toHaveLength(2)
      expect(hostRulesText(empty)).toBe('')
      expect(logged).toHaveLength(3)
      expect(logged[2]).toContain('is empty')
    } finally {
      e.mockRestore()
    }
  })

  test('in a task agent’s instructions it says what it stands in for; no text, no words', () => {
    expect(hostRulesPrompt('')).toBe('')
    const p = hostRulesPrompt('One rule.')
    expect(p).toContain('Host rules')
    expect(p).toContain('folders above your worktree')
    expect(p).toEndWith('\n\nOne rule.')
  })
})
