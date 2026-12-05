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
        body: ['Place by score among the models with enough tasks.', `Fewer than ${c.minSample} tasks is a low sample: its numbers are kept and it has no rank (a dash).`],
        good: '1 is the best score of this window.',
      }
    case 'label':
      return {
        title: 'Model',
        body: ['The model, its provider and CLI, and where Settings put it for this role: primary, backup or inactive.'],
        good: 'A model in use that ranks well is working; an inactive one with a high score may deserve a place.',
      }
    case 'score':
      return {
        title: 'Score',
        body: [
          `Weighted mean of five parts, 0 to 100: ${PARTS.map(([, name]) => name).join(', ')}. The ${PRESET_NAMES[c.preset]} preset weighs them ${weightsWords(c.weights)}.`,
          'A part nothing measured is left out and the rest is scaled to fill the gap, so it counts as neutral. Efficiency is relative to the other rows, so it moves with the filters.',
          `Fewer than ${c.minSample} tasks is low and unranked.`,
        ],
        good: `${SCORE_KEEP} or more is Keep; under ${SCORE_KEEP} is Watch; under ${SCORE_REVIEW} is Review.`,
      }
    case 'tasks':
      return {
        title: 'N',
        body: [`Finished tasks counted in this window${reviewer ? ' (each a task it reviewed)' : ''}; Clean runs only leaves out model switches and review rounds given back.`],
        good: `At least ${c.minSample}: fewer is not yet a pattern.`,
      }
    case 'merge':
      return reviewer
        ? {
            title: 'Valid %',
            body: ['Share of its review runs that completed with findings; one that was lost counts against it. The Delivery and Stability part.'],
            good: `${pc(VALID_GOOD)} or more; a reviewer that often fails to answer is flagged.`,
          }
        : {
            title: 'Merge',
            body: [`Share of its tasks merged (not closed), less ${pc(UNREVIEWED_COST)} of those merged unreviewed. The Delivery part.`],
            good: `${pc(MERGE_GOOD)} or more. Under ${pc(MERGE_REVIEW)} is flagged Review.`,
          }
    case 'review':
      return {
        title: 'Review',
        body: ['Review rounds a task needed, and for a task agent the share that took a single one. The main input of Quality, with the ratings.'],
        good: `Under ${num(ROUNDS_WATCH)} rounds; ${num(ROUNDS_WATCH)} or more is Watch, ${num(ROUNDS_REVIEW)} or more is Review.`,
      }
    case 'gate':
      return {
        title: 'Gate',
        body: [`Share of merge-gate runs and pre-flight checks passed on the first try: ${pc(GATE_PART)} gate, ${pc(PREFLIGHT_PART)} pre-flight. The Gate part.`],
        good: `${pc(GATE_GOOD)} or more. Under ${pc(GATE_REVIEW)} is flagged Review.`,
      }
    case 'stability':
      return {
        title: 'Stability',
        body: ['Stalls, takeovers and run-outs; the Stability part is 100 minus a penalty for each.'],
        good: `Clean. A stall on ${pc(STALL_WATCH)} of its tasks, or a takeover on ${pc(TAKEOVER_WATCH)}, is Watch.`,
      }
    case 'time':
      return {
        title: 'Time',
        body: ['Median time the agent was at work on a task ("wall" means only the clock time was known). Part of Efficiency, relative to the rows.'],
        good: 'Shorter than the other rows, at the same quality.',
      }
    case 'usage':
      return {
        title: 'Usage',
        body: ["Median tokens a task used, plus the CLI's cost estimate where given. Part of Efficiency; no figure is not a mark down."],
        good: 'Lower than the other rows, at the same quality.',
      }
    case 'rating':
      return {
        title: 'Rating',
        body: ["The human's thumbs up and down. Part of Quality, with the rounds."],
        good: `More up than down. ${RATINGS_DOWN_WATCH} or more down, and more than up, is Watch.`,
      }
    case 'signal':
      return {
        title: 'Signal',
        body: ['Keep, Watch, Review or Low sample, from the score, merges, rounds, the gate, takeovers, stalls and run-outs; Details give the reasons.'],
        good: 'Keep: consistent across delivery, review and stability.',
      }
  }
}
