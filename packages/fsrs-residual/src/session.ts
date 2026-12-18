import * as z from 'zod/mini'
import * as history from './history.js'

/** The user's cross-card review stream at one moment, as plain JSON. */
export type ResidualSessionState = Readonly<history.UserHistory>

/** Validates a persisted `ResidualSessionState` and returns it frozen. */
export const residualSessionStateSchema = z.readonly(
  z.object({
    recall20: z.number(),
    recall200: z.number(),
    recall50SameDay: z.number(),
    recall50LongTerm: z.number(),
    err50: z.number(),
    err100SameDay: z.number(),
    err100LongTerm: z.number(),
    lastScoredDay: z.nullable(z.int()),
    day: z.nullable(z.int()),
    nthToday: z.int().check(z.nonnegative()),
  })
)

export const createSessionState = (): ResidualSessionState => history.NEW_USER

/** One counted review. A card's first only counts for `nthToday`. */
export type ResidualSessionReview =
  | Pick<history.ScoredReview, 'day' | 'rating'>
  | history.ScoredReview

/** Counts a review in O(1), as a replay does; `state` is the undo snapshot. */
export function applySessionReview(
  state: ResidualSessionState,
  review: ResidualSessionReview
) {
  if (!Number.isSafeInteger(review.day))
    throw new Error('Expected an integer review day')
  if (![1, 2, 3, 4].includes(review.rating))
    throw new Error('Expected a rating of 1-4')
  const nextState = { ...state }
  history.countReview(nextState, review.day)
  if ('p' in review) {
    if (!(review.p > 0 && review.p < 1)) throw new Error('Expected p in (0, 1)')
    if (typeof review.sameDay !== 'boolean')
      throw new Error('Expected a boolean sameDay')
    history.scoreUser(nextState, review)
  }
  return { nextState: Object.freeze(nextState), undoSnapshot: state }
}
export type ResidualSessionTransition = ReturnType<typeof applySessionReview>

/** Replays the user's revlogs, oldest first and with card IDs, into a state. */
export function rebuildSessionState(
  revlogs: readonly history.ResidualRevlog[],
  fsrs: history.FSRS7,
  studyDay?: history.StudyDay
): ResidualSessionState {
  const entries = history.parseRevlogs(revlogs)
  // No card has an empty ID, so none is the target.
  return Object.freeze(history.replayRevlogs(entries, '', fsrs, studyDay).user)
}
