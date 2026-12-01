// The reviewer's prompt belongs to Shepherdr, not to the task agent writing it by hand (SHE-183): a template in the
// repo, filled in when a round is counted with the task, its brief, the base and merge-base, the repo's rule files and
// the wording every reviewer CLI must see, then written under the task's $SHEPHERDR_TMP. One prompt for all five
// reviewer CLIs and for the subagent fallback; the diff is read by reference, never pasted inline (SHE-180).
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { head, isAncestor } from './engine/git.ts'
import { SEVERITIES } from './prompts.ts'
import { ensureTaskTmp, taskTmpDir } from './task-tmp.ts'

/** the template beside this server file, in the checkout the code runs from (a release, a worktree, or a gate run whose
 *  SHEPHERDR_ROOT names the live install): ROOT would point at that other install, which has no template yet. */
export const REVIEWER_TEMPLATE = join(import.meta.dir, '..', '..', 'skill', 'shepherdr-reviewer', 'PROMPT.md')

/** the rule files a reviewer is pointed at, when the worktree has them */
export const RULES = ['AGENTS.md', 'CLAUDE.md', 'REVIEW.md']

/** where a round's prompt is written: the agent's own TMPDIR, named so the round's file survives the next count */
export const reviewerPromptPath = (id: string, round: number) => join(taskTmpDir(id), `reviewer-${id}-${round}.md`)
export const reviewerPromptFile = (id: string, round: number) => {
  ensureTaskTmp(id)
  return reviewerPromptPath(id, round)
}

/** where a round's findings are kept, beside its prompt: the next round's reviewer checks the fixes against them, by
 *  reference (a file named in the prompt, never findings pasted into it) */
export const reviewerFindingsPath = (id: string, round: number) => join(taskTmpDir(id), `reviewer-${id}-${round}-findings.md`)

/** the most findings text kept for a round, and read from a headless reviewer's output file (`--findings`) */
export const FINDINGS_MAX = 200_000

/** keep a round's findings in the task's temp folder: the file the next round's prompt names */
export function keepFindings(id: string, round: number, text: string): string {
  ensureTaskTmp(id)
  const file = reviewerFindingsPath(id, round)
  writeFileSync(file, `${text.trim()}\n`)
  return file
}

/** the newest round recorded on a commit, and where its findings are kept when they are: what a later round checks the
 *  fixes against. A headless round run without `--findings`, or one from before findings were kept, has no file */
export interface EarlierRound {
  round: number
  file?: string
}
export function earlierRound(id: string, reviewed: { round: number; rebase?: true }[] | undefined): EarlierRound | undefined {
  // a short rebase review judged only what the base moved: the fixes to check are those of the last normal round
  const r = [...(reviewed ?? [])].reverse().find((x) => !x.rebase)
  if (!r) return undefined
  const file = reviewerFindingsPath(id, r.round)
  return { round: r.round, ...(existsSync(file) ? { file } : {}) }
}

/** the merge base, read synchronously so a round can write its prompt as it is counted (including a wake-up round).
 *  Prefers origin/<base> as mergeBase() does; a worktree with no git falls back to the base name, and the prompt still
 *  carries the command to resolve it. */
export function mergeBaseOf(wt: string, base: string): string {
  if (!wt) return base
  for (const ref of [`origin/${base}`, base]) {
    if (spawnSync('git', ['-C', wt, 'rev-parse', '--verify', '--quiet', ref], { stdio: 'ignore' }).status === 0) {
      const mb = spawnSync('git', ['-C', wt, 'merge-base', ref, 'HEAD'], { encoding: 'utf8' })
      return mb.status === 0 && mb.stdout.trim() ? mb.stdout.trim() : ref
    }
  }
  return base
}

/** the rule files that exist at the worktree's root, with their absolute paths */
export function rulesIn(wt: string): string[] {
  return wt ? RULES.filter((f) => existsSync(join(wt, f))).map((f) => join(wt, f)) : []
}

export interface PromptFacts {
  id: string
  round: number
  title: string
  brief: string
  base: string
  mergeBase: string
  worktree: string
  privacy: string
  /** the newest reviewed commit still on this branch: a round after the first looks at what changed since it */
  since?: string
  /** a short review of only what a rebase or merge of the base changed in the own diff */
  rebase?: true
  /** the lines of the change's own diff that moved under the rebase, for that short review to judge */
  delta?: string[]
  /** the newest earlier round recorded on a commit, with its findings file when Shepherdr kept one: a later round checks
   *  its fixes against it. None: no round was recorded yet (an earlier round that reviewed nothing recorded none) */
  earlier?: EarlierRound
  /** the task's Must fix level, so a later round knows which findings are follow-ups */
  mustFix?: string
  rules?: string[]
}

/** the newest round's commit that is still an ancestor of the worktree's HEAD (a rebase may have left it behind) */
export function lastReviewedOf<T extends { commit: string }>(reviewed: T[] | undefined, wt: string, at = head(wt)): T | undefined {
  return at ? [...(reviewed ?? [])].reverse().find((r) => r.commit === at || isAncestor(wt, r.commit, at)) : undefined
}

/**
 * What this round looks at. The first round reads the whole change. A later round checks the fixes (upstream's #1557,
 * #1116): for each earlier finding at or above Must fix, whether it is fixed, not fixed or broke something, over what
 * changed since the last reviewed commit, with the whole change as context only. It is no fresh hunt: a new problem in code
 * an earlier round already passed is a follow-up, below Must fix. The earlier findings are named by file, never pasted;
 * where Shepherdr has none (an older task, a headless round run without --findings) it says so. A later round whose
 * reviewed commit a rebase left off the branch has no range to name, and says so: the whole change is what it must read
 * again. A round after one that reviewed nothing is the first round: nothing was recorded.
 */
export const focusWords = (since: string | undefined, round = 1, rebase?: true, delta?: string[], earlier?: EarlierRound, mustFix?: string) => {
  if (rebase) {
    const shown = delta?.length
      ? `\n\nThe lines of this change's own diff that the base moved:\n${delta
          .slice(0, 40)
          .map((l) => `    ${l}`)
          .join('\n')}`
      : ''
    return (
      `Short rebase review: judge only the delta below — what the base move changed in this change's own diff (values derived from the base and conflict resolutions) — with the whole change above as context.` +
      ` Report any line of the change's own work that the rebase dropped or altered; that needs its own normal round.${shown}`
    )
  }
  const bar = mustFix && SEVERITIES.includes(mustFix) ? `Must fix (${mustFix})` : 'Must fix'
  const below = mustFix && SEVERITIES.includes(mustFix) ? SEVERITIES.slice(SEVERITIES.indexOf(mustFix) + 1) : []
  const check = earlier?.file
    ? `Round ${earlier.round}'s findings are in ${earlier.file}: read that file. For each finding in it at or above ${bar}, say whether it is fixed, not fixed, or the fix broke something it touches: one line each, first, under "Earlier findings:", and tag one that is not fixed or broken as it was tagged.`
    : `The earlier findings are not at hand (an older task, or a round run headless without --findings), so judge the change since the last reviewed commit on its own.`
  if (since)
    return (
      `Later round: this round checks the fixes. ${check} Review what changed since the last reviewed commit ${since.slice(0, 7)} (git diff ${since}..HEAD and git log --oneline ${since}..HEAD, including any merge's conflict resolutions); the whole change above is context only.` +
      ` No fresh hunt: a new problem in code an earlier round already passed is a follow-up, tagged ${below.length ? `${below.slice(0, -1).join(', ')}${below.length > 1 ? ' or ' : ''}${below.at(-1)}` : 'trivial'} (below ${bar}), never at or above it.`
    )
  if (earlier)
    return (
      `Round ${round}: the commit the last round reviewed is no longer on this branch (it was rebased), so review the whole change above again, and look for what the rebase changed in it.` +
      (earlier.file ? ` ${check}` : '')
    )
  return 'First round: review the whole change above.'
}

/** fill the template with one round's facts. Pure: the template is passed in so a test can pin its key lines and a
 *  missing placeholder is a loud failure, not a prompt with a gap in it. */
export function fillReviewerPrompt(o: PromptFacts, template = readFileSync(REVIEWER_TEMPLATE, 'utf8')): string {
  const rules = o.rules?.length ? `Read these repo rules before judging anything:\n${o.rules.map((f) => `- ${f}`).join('\n')}` : `No AGENTS.md, CLAUDE.md or REVIEW.md at the root of this worktree.`
  const words: Record<string, string> = {
    TASK_ID: o.id,
    TASK_TITLE: o.title,
    ROUND: String(o.round),
    BRIEF: o.brief.trim(),
    BASE: o.base,
    MERGE_BASE: o.mergeBase,
    WORKTREE: o.worktree,
    FOCUS: focusWords(o.since, o.round, o.rebase, o.delta, o.earlier, o.mustFix),
    RULES: rules,
    PRIVACY: o.privacy.trim(),
  }
  // Look for unfilled keys in the *template*, never in the filled text: a brief about Handlebars may itself say
  // `{{BRIEF}}`, which is content, not a gap in the template.
  const missing = [...template.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).find((key) => key !== undefined && !(key in words))
  if (missing) throw new Error(`The reviewer prompt template has an unfilled placeholder: {{${missing}}}`)
  return template.replace(/\{\{(\w+)\}\}/g, (_whole, key: string) => words[key] ?? _whole)
}

/** write the round's prompt under the task's temp folder and name the file; called where the round is counted */
export function writeReviewerPrompt(o: Omit<PromptFacts, 'mergeBase' | 'rules'> & { mergeBase?: string; rules?: string[]; template?: string }): string {
  const file = reviewerPromptFile(o.id, o.round)
  const text = fillReviewerPrompt(
    {
      ...o,
      mergeBase: o.mergeBase ?? mergeBaseOf(o.worktree, o.base),
      rules: o.rules ?? rulesIn(o.worktree),
    },
    o.template,
  )
  writeFileSync(file, text)
  return file
}
