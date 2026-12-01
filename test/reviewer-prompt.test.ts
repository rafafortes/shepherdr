// The reviewer's prompt is Shepherdr's own (SHE-183): one template in the repo, filled when a round is counted and
// written under the task's temp folder, so all five reviewer CLIs and a subagent get the same words and never a pasted
// diff. This file pins the template's key lines and the fill/write path; review-run-cli.test.ts shows each CLI's round
// reading the file, and review-reviewer.test.ts shows the round's answer naming it.
import { describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  earlierRound,
  fillReviewerPrompt,
  focusWords,
  keepFindings,
  lastReviewedOf,
  mergeBaseOf,
  REVIEWER_TEMPLATE,
  reviewerFindingsPath,
  reviewerPromptFile,
  reviewerPromptPath,
  rulesIn,
  writeReviewerPrompt,
} from '../server/live/reviewer-prompt.ts'
import { tmp } from './tmp.ts'

describe('the template Shepherdr owns', () => {
  test('its key lines say what every reviewer must do and write', () => {
    const t = readFileSync(REVIEWER_TEMPLATE, 'utf8')
    expect(t).toContain('Read only: never edit files, commit or push')
    expect(t).toContain('git diff {{MERGE_BASE}}...HEAD')
    expect(t).toContain('git log --oneline {{MERGE_BASE}}..HEAD')
    expect(t).toContain("This round's focus")
    expect(t).toContain('{{FOCUS}}')
    expect(t).toContain('Never a diff pasted into this prompt or your answer')
    expect(t).toContain('{{RULES}}')
    expect(t).toContain("critical (breaks or loses people's work)")
    expect(t).toContain('major (a user would hit it, or it proves a')
    expect(t).toContain('claim false), minor (rarely hit) or trivial (style)')
    // upstream's calibration (#1557): what could plausibly go wrong here, most important first
    expect(t).toContain('Report only what could plausibly go wrong in this repo, as its own people, tools and machines use it, most important')
    expect(t).toContain('Something that needs tampering, a hostile setup or contrived timing is minor at most.')
    expect(t).toContain('On a later round it is context only')
    expect(t).toContain('<tag> <file>:<line>: <what is wrong>')
    expect(t).toContain('Fix: <what to do instead>')
    expect(t).toContain('Not run in my sandbox:')
    expect(t).toContain('Shepherdr feedback:')
    expect(t).toContain('No praise, no summary of the diff')
    expect(t).toContain('LAST plain message')
    expect(t).toContain('never a plan to approve')
    expect(t).toContain('start no other agents')
    expect(t).toContain('{{PRIVACY}}')
  })

  const facts = {
    id: 'RV-9',
    round: 2,
    title: 'Reviewed change',
    brief: 'Add b.txt.',
    base: 'main',
    mergeBase: 'abc123',
    worktree: '/work/tree',
    privacy: 'PRIVATE from default: (none)',
  }

  test('every placeholder is filled: task, brief, diff commands, rules, privacy', () => {
    const p = fillReviewerPrompt({ ...facts, rules: ['/work/tree/AGENTS.md'] })
    expect(p).toContain('Task: RV-9 - Reviewed change')
    expect(p).toContain('Review round: 2')
    expect(p).toContain('Add b.txt.')
    expect(p).toContain('git diff abc123...HEAD')
    expect(p).toContain('- /work/tree/AGENTS.md')
    expect(p).toContain('PRIVATE from default: (none)')
    expect(p).not.toContain('{{')
  })

  test('the first round reads the whole change; a later one checks the fixes over what changed since the last reviewed commit', () => {
    const first = fillReviewerPrompt({ ...facts, round: 1 })
    expect(first).toContain('First round: review the whole change above.')
    const later = fillReviewerPrompt({ ...facts, round: 2, since: 'abc123def456' })
    expect(later).toContain('git diff abc123def456..HEAD')
    expect(later).toContain('git log --oneline abc123def456..HEAD')
    expect(later).toContain('git diff abc123...HEAD') // the whole change stays, as context
    expect(later).toContain('the whole change above is context only')
    expect(later).not.toContain('{{')
    expect(focusWords('abc123def456', 2)).toContain('Later round: this round checks the fixes.')
    // a later round whose reviewed commit a rebase left behind has no range to name: it says so, never "First round"
    expect(focusWords(undefined, 3, undefined, undefined, { round: 2 })).toContain('Round 3: the commit the last round reviewed is no longer on this branch (it was rebased)')
    expect(focusWords(undefined, 1)).toBe('First round: review the whole change above.')
    // a round after one that reviewed nothing recorded nothing: it is the first round for the reviewer
    expect(focusWords(undefined, 3)).toBe('First round: review the whole change above.')
    // a short rebase review names the delta; with no lines to name it still says what to judge
    expect(focusWords(undefined, 2, true)).toContain('Short rebase review: judge only the delta below')
    expect(focusWords(undefined, 2, true)).not.toContain('The lines of this change')
    expect(focusWords(undefined, 2, true, ['hash.txt: - const HASH'])).toContain('hash.txt: - const HASH')
  })

  test("a later round checks the earlier round's findings by reference, never pasted, and starts no fresh hunt", () => {
    const file = '/tmp/shepherdr-task/RV-9/reviewer-RV-9-1-findings.md'
    const words = focusWords('abc123def456', 2, undefined, undefined, { round: 1, file }, 'major')
    expect(words).toBe(
      `Later round: this round checks the fixes. Round 1's findings are in ${file}: read that file. For each finding in it at or above Must fix (major), say whether it is fixed, not fixed, or the fix broke something it touches: one line each, first, under "Earlier findings:", and tag one that is not fixed or broken as it was tagged.` +
        " Review what changed since the last reviewed commit abc123d (git diff abc123def456..HEAD and git log --oneline abc123def456..HEAD, including any merge's conflict resolutions); the whole change above is context only." +
        ' No fresh hunt: a new problem in code an earlier round already passed is a follow-up, tagged minor or trivial (below Must fix (major)), never at or above it.',
    )
    // what is below the bar depends on it, and a bar of trivial leaves nothing below it
    expect(focusWords('abc123def456', 2, undefined, undefined, { round: 1, file }, 'critical')).toContain('tagged major, minor or trivial (below Must fix (critical))')
    expect(focusWords('abc123def456', 2, undefined, undefined, { round: 1, file }, 'minor')).toContain('tagged trivial (below Must fix (minor))')
    expect(focusWords('abc123def456', 2, undefined, undefined, { round: 1, file }, 'trivial')).toContain('tagged trivial (below Must fix (trivial))')
    expect(focusWords('abc123def456', 2, undefined, undefined, { round: 1, file })).toContain('at or above Must fix, say whether it is fixed')
    // the findings themselves are in the file: the prompt carries its name only
    const prompt = fillReviewerPrompt({ ...facts, since: 'abc123def456', earlier: { round: 1, file }, mustFix: 'major' })
    expect(prompt).toContain(file)
    expect(prompt).not.toContain('{{')
  })

  test('with no findings file the prompt says the earlier findings are not at hand, and still judges the change since', () => {
    for (const earlier of [undefined, { round: 1 }]) {
      const words = focusWords('abc123def456', 2, undefined, undefined, earlier, 'major')
      expect(words).toContain('The earlier findings are not at hand (an older task, or a round run headless without --findings), so judge the change since the last reviewed commit on its own.')
      expect(words).toContain('git diff abc123def456..HEAD')
      expect(words).toContain('No fresh hunt')
      expect(words).not.toContain('Earlier findings:')
    }
    // a reviewed commit a rebase left off the branch still points at the findings, when there are some
    const file = '/tmp/x/reviewer-RV-9-1-findings.md'
    expect(focusWords(undefined, 2, undefined, undefined, { round: 1, file })).toContain(`Round 1's findings are in ${file}`)
    expect(focusWords(undefined, 2, undefined, undefined, { round: 1 })).not.toContain('not at hand')
  })

  test("a round's findings are kept beside its prompt, and the newest recorded round's are the ones the next round names", () => {
    const id = 'RV-FIND'
    const file = keepFindings(id, 1, '\n  major hello.txt:1: it breaks\nFix: do not\n\n')
    expect(file).toBe(reviewerFindingsPath(id, 1))
    expect(file).toBe(join(reviewerPromptPath(id, 1), '..', `reviewer-${id}-1-findings.md`))
    expect(readFileSync(file, 'utf8')).toBe('major hello.txt:1: it breaks\nFix: do not\n')
    // none recorded yet: nothing to check; the newest record's file when there is one; its round without a file when not
    expect(earlierRound(id, undefined)).toBeUndefined()
    expect(earlierRound(id, [])).toBeUndefined()
    expect(earlierRound(id, [{ round: 1 }])).toEqual({ round: 1, file })
    expect(earlierRound(id, [{ round: 1 }, { round: 2 }])).toEqual({ round: 2 })
    // a short rebase review after it is not the round whose fixes are checked: the last normal round is
    expect(earlierRound(id, [{ round: 1 }, { round: 2, rebase: true }])).toEqual({ round: 1, file })
    expect(earlierRound(id, [{ round: 1, rebase: true }])).toBeUndefined()
  })

  test('with no rule files it says so, and an unfilled placeholder is a loud failure', () => {
    expect(fillReviewerPrompt(facts)).toContain('No AGENTS.md, CLAUDE.md or REVIEW.md at the root of this worktree.')
    expect(() => fillReviewerPrompt(facts, 'Task {{TASK_ID}} {{OTHER}}')).toThrow('unfilled placeholder: {{OTHER}}')
  })

  test('placeholder-looking text in the brief is content, not a gap in the template', () => {
    const p = fillReviewerPrompt({ ...facts, brief: 'render `{{BRIEF}}` in the page' })
    expect(p).toContain('render `{{BRIEF}}` in the page')
  })

  test('the round writes its prompt under the task temp folder and names the same path', () => {
    const file = writeReviewerPrompt({ ...facts, template: 'Task {{TASK_ID}} round {{ROUND}}: {{BRIEF}}' })
    expect(file).toBe(reviewerPromptFile('RV-9', 2))
    expect(file).toBe(reviewerPromptPath('RV-9', 2))
    expect(readFileSync(file, 'utf8')).toBe('Task RV-9 round 2: Add b.txt.')
  })
})

describe('the change is read by reference, not pasted', () => {
  test('the merge base prefers origin/<base>, then the local base, then the base name with no repo', () => {
    const repo = tmp('review-prompt-repo')
    mkdirSync(repo, { recursive: true })
    execSync('git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init', { cwd: repo, shell: '/bin/sh' })
    const first = execSync('git rev-parse HEAD', { cwd: repo, encoding: 'utf8' }).trim()
    execSync(`git update-ref refs/remotes/origin/main ${first}`, { cwd: repo, shell: '/bin/sh' })
    execSync('git checkout -qb work && echo work > work.txt && git add -A && git commit -qm work', { cwd: repo, shell: '/bin/sh' })
    expect(mergeBaseOf(repo, 'main')).toBe(first)
    // without the remote ref the local base answers the same
    execSync('git update-ref -d refs/remotes/origin/main', { cwd: repo, shell: '/bin/sh' })
    expect(mergeBaseOf(repo, 'main')).toBe(first)
    // a worktree with no git still gets a prompt, with the base name and the command to resolve it
    expect(mergeBaseOf(tmp('review-prompt-no-repo'), 'main')).toBe('main')
    expect(mergeBaseOf('', 'main')).toBe('main')
  })

  test('the last reviewed commit is the newest one still on the branch', () => {
    const dir = tmp('review-prompt-ancestor')
    mkdirSync(dir, { recursive: true })
    execSync('git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init', { cwd: dir, shell: '/bin/sh' })
    const a = execSync('git rev-parse HEAD', { cwd: dir, encoding: 'utf8' }).trim()
    execSync('echo more >> README.md && git commit -qam more', { cwd: dir, shell: '/bin/sh' })
    const b = execSync('git rev-parse HEAD', { cwd: dir, encoding: 'utf8' }).trim()
    execSync('echo last >> README.md && git commit -qam last', { cwd: dir, shell: '/bin/sh' })
    const c = execSync('git rev-parse HEAD', { cwd: dir, encoding: 'utf8' }).trim()
    expect(lastReviewedOf([{ commit: a }, { commit: b }], dir, c)).toEqual({ commit: b })
    expect(lastReviewedOf([{ commit: a }], dir, a)).toEqual({ commit: a })
    // a commit a rebase left behind is no longer an ancestor: no old round is named
    expect(lastReviewedOf([{ commit: '0'.repeat(40) }], dir, c)).toBeUndefined()
    expect(lastReviewedOf([{ commit: a }], '', c)).toBeUndefined()
  })

  test('only the rule files the worktree has are pointed at', () => {
    const repo = tmp('review-prompt-rules')
    mkdirSync(repo, { recursive: true })
    writeFileSync(join(repo, 'AGENTS.md'), 'rules')
    writeFileSync(join(repo, 'REVIEW.md'), 'review')
    expect(rulesIn(repo)).toEqual([join(repo, 'AGENTS.md'), join(repo, 'REVIEW.md')])
    expect(rulesIn('')).toEqual([])
  })
})
