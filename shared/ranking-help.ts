// What each column of Settings → Models → Ranking says, in words: the panel a header opens. It reads the marks the formulas use
// (shared/ranking-marks.ts) and sits beside them (server/live/model-ranking.ts: the sub-scores in taskRows and reviewerDrafts,
// the composite in scoreOf, the signals in signalOf), so a change to one is a change to the other; test/ranking-help.test.ts
// checks every column has its text and that the numbers in it are the marks.
import {
  GATE_GOOD,
  GATE_PART,
  GATE_REVIEW,
  MERGE_GOOD,
  MERGE_REVIEW,
  PREFLIGHT_PART,
  RATINGS_DOWN_WATCH,
  ROUNDS_REVIEW,
  ROUNDS_WATCH,
  SCORE_KEEP,
  SCORE_REVIEW,
  STALL_WATCH,
  TAKEOVER_WATCH,
  UNREVIEWED_COST,
  VALID_GOOD,
} from './ranking-marks.ts'
import type { RankingPreset, RankingRole, RankingWeights } from './types.ts'

/** the columns of the table, in order: the keys the screen sorts by */
export const RANKING_COLUMNS = ['rank', 'label', 'score', 'tasks', 'merge', 'review', 'gate', 'stability', 'time', 'usage', 'rating', 'signal'] as const
export type RankingColumn = (typeof RANKING_COLUMNS)[number]

/** the five parts of a score, in the order their weights are spelled */
const PARTS: [keyof RankingWeights, string][] = [
  ['delivery', 'Delivery'],
  ['quality', 'Quality'],
  ['gate', 'Gate'],
  ['stability', 'Stability'],
  ['efficiency', 'Efficiency'],
]

const PRESET_NAMES: Record<RankingPreset, string> = { balanced: 'Balanced', quality: 'Quality', reliability: 'Reliability', efficiency: 'Efficiency', custom: 'Custom' }

/** what a panel needs to say the numbers in use: the preset and its weights, and the role the table is about */
export interface HelpContext {
  preset: RankingPreset
  weights: RankingWeights
  role: RankingRole
  minSample: number
}

/** one column's panel: its name, what it measures, and what is good */
export interface ColumnHelp {
  title: string
  /** what it measures, where the number comes from, how it is computed */
  body: string[]
  /** what a good value looks like */
  good: string
}

/** a preset's weights in the order of the five parts: 25/30/20/15/10 */
export const weightsWords = (w: RankingWeights) => PARTS.map(([k]) => Math.round(w[k])).join('/')

/** a share of a row's tasks as the panel says it: 12% */
const pc = (x: number) => `${Math.round(x * 100)}%`
/** a number with its decimal when it has one: 2.5, 3.2 */
const num = (x: number) => (Number.isInteger(x) ? `${x}` : x.toFixed(2).replace(/0$/, ''))

/** the text of a column's panel */
export function columnHelp(col: RankingColumn, c: HelpContext): ColumnHelp {
  const reviewer = c.role === 'reviewer'
  switch (col) {
    case 'rank':
      return {
        title: '#',
        body: [
          'The place of the model when the models with enough tasks are put in the order of their score, best first.',
          `A row with fewer than ${c.minSample} tasks is a low sample: it keeps its numbers and has no rank (a dash).`,
        ],
        good: '1 is the best score of this window.',
      }
    case 'label':
      return {
        title: 'Model',
        body: ['The model the tasks ran on, with its provider and CLI, and where Settings put it for this role: primary, backup or inactive.', 'Click the header to sort by name.'],
        good: 'A model in use (primary or backup) that ranks well is working; an inactive one with a high score may deserve a place.',
      }
    case 'score':
      return {
        title: 'Score',
        body: [
          `The weighted mean of five parts, 0 to 100: ${PARTS.map(([, name]) => name).join(', ')}. The ${PRESET_NAMES[c.preset]} preset weighs them ${weightsWords(c.weights)}.`,
          'A part nothing measured is left out and the weights of the others are scaled to fill the gap, so it counts as neutral. Efficiency is relative to the other rows of the table (fastest and lightest score highest), so it moves when the filters change.',
          `A row with fewer than ${c.minSample} tasks is marked low and has no rank.`,
        ],
        good: `${SCORE_KEEP} or more is Keep; under ${SCORE_KEEP} is Watch; under ${SCORE_REVIEW} is Review.`,
      }
    case 'tasks':
      return {
        title: 'N',
        body: [
          `The finished tasks the row was counted on in this window${reviewer ? ' (each a task this model reviewed)' : ''}. With Clean runs only, tasks that switched model or had a review round given back are left out.`,
        ],
        good: `At least ${c.minSample}: fewer is a low sample and the numbers are not yet a pattern.`,
      }
    case 'merge':
      return reviewer
        ? {
            title: 'Valid %',
            body: [
              'The share of its review runs that completed with findings, over the runs it was given: a run that was lost (cut off, errored, nothing written) does not count as valid. It is the Delivery and Stability part of a reviewer’s score.',
            ],
            good: `${pc(VALID_GOOD)} or more; a reviewer that often fails to answer is flagged.`,
          }
        : {
            title: 'Merge',
            body: [`The share of the tasks that ended merged (not closed). It is the Delivery part of the score, less ${pc(UNREVIEWED_COST)} of the share merged without a review.`],
            good: `${pc(MERGE_GOOD)} or more. Under ${pc(MERGE_REVIEW)} is flagged Review.`,
          }
    case 'review':
      return {
        title: 'Review',
        body: [
          'The review rounds a task needed on average, and (for a task agent) the share that was enough with a single round. Fewer rounds mean the first version was already good. It is the main input of the Quality part, together with the human’s ratings.',
        ],
        good: `Under ${num(ROUNDS_WATCH)} rounds, with most tasks passing on the first. ${num(ROUNDS_WATCH)} or more is Watch; ${num(ROUNDS_REVIEW)} or more is Review.`,
      }
    case 'gate':
      return {
        title: 'Gate',
        body: [
          `The share of merge-gate runs (and of pre-flight checks) the change passed on its first try: ${pc(GATE_PART)} gate, ${pc(PREFLIGHT_PART)} pre-flight. It is the Gate part of the score.`,
        ],
        good: `${pc(GATE_GOOD)} or more. Under ${pc(GATE_REVIEW)} is flagged Review.`,
      }
    case 'stability':
      return {
        title: 'Stability',
        body: [
          'What went wrong on the tasks: stalls (the agent stopped working), takeovers (a task moved to another model) and run-outs (the model ran out of allowance). Clean means none. It is the Stability part: 100 minus a penalty for each.',
        ],
        good: `Clean. A stall on ${pc(STALL_WATCH)} of its tasks, or a takeover on ${pc(TAKEOVER_WATCH)}, is Watch.`,
      }
    case 'time':
      return {
        title: 'Time',
        body: [
          'The median time the agent was at work on a task, from the active time Shepherdr measured; "wall" means only the wall-clock time from start to done was known. Part of Efficiency, relative to the other rows.',
        ],
        good: 'Shorter than the other rows, at the same quality.',
      }
    case 'usage':
      return {
        title: 'Usage',
        body: [
          'The median tokens a task used, and the cost estimate where the model reports one (pi and some others). Part of Efficiency, relative to the other rows; a model with no figure is not marked down for it.',
        ],
        good: 'Lower than the other rows, at the same quality.',
      }
    case 'rating':
      return {
        title: 'Rating',
        body: ['The human’s thumbs on the tasks of this row: up and down. They feed the Quality part with the review rounds.'],
        good: `More up than down. ${RATINGS_DOWN_WATCH} or more down, and more than up, is Watch.`,
      }
    case 'signal':
      return {
        title: 'Signal',
        body: [
          'What the row suggests: Keep, Watch, Review, or Low sample. It is set from the score and from thresholds on merges, review rounds, the gate, takeovers, stalls and run-outs; expand the row for the reasons.',
        ],
        good: 'Keep: consistent across delivery, review and stability.',
      }
  }
}
