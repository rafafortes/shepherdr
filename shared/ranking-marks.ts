// The marks and factors a Ranking row is judged by: the ones its signal is set from and the weights its score uses. The
// server's formulas (server/live/model-ranking.ts: signalOf, taskRows) and the words a column's help panel shows
// (shared/ranking-help.ts) both read them, so a number changed for one is a number changed for the other.

/** the score a row under which it is Review, and under which it is Watch (Keep from this one up) */
export const SCORE_REVIEW = 55
export const SCORE_KEEP = 75
/** the review rounds a task needed: Watch from this many, Review from a higher one */
export const ROUNDS_WATCH = 2.5
export const ROUNDS_REVIEW = 3.2
/** the share of its tasks a row was taken over on: Watch, and Review */
export const TAKEOVER_WATCH = 0.12
export const TAKEOVER_REVIEW = 0.25
/** the share of its tasks a row stalled on that is Watch */
export const STALL_WATCH = 0.25
/** the share of its tasks a row merged: under this it is Review, at this it is good */
export const MERGE_REVIEW = 0.75
export const MERGE_GOOD = 0.9
/** a reviewer's share of valid runs that is good advice: 90% */
export const VALID_GOOD = 0.9
/** the share of its gate runs a row passed: under this it is Review, at this it is good */
export const GATE_REVIEW = 0.7
export const GATE_GOOD = 0.9
/** the gate part's own split: the merge gate, then the pre-flight check */
export const GATE_PART = 0.7
export const PREFLIGHT_PART = 0.3
/** what a task merged without a review costs the delivery part: a quarter of its share */
export const UNREVIEWED_COST = 0.25
/** run-outs per 10 tasks, and the human's thumbs down, that are Watch */
export const RUNOUTS_WATCH = 2
export const RATINGS_DOWN_WATCH = 2
