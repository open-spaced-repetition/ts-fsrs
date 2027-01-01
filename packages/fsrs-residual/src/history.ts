import { isObject, ratings, states } from '@open-spaced-repetition/srs-kit'
import { Rating, State } from 'ts-fsrs'
import * as fsrs7 from 'ts-fsrs/models/fsrs-7'
import { fields, schemaOf } from './schema.js'

// Times are epoch milliseconds and elapsed times are fractional days.

export const DAY_MS = 86_400_000

/** A number counts days since the Unix epoch, as numeric chronos do. */
export type ResidualTime = Date | number | { epochMilliseconds: number }
/** Epoch milliseconds, or undefined for the built-in conversion. */
export type ToEpochMs = (time: unknown) => number | undefined
/** Study day of an epoch-ms time; UTC days by default. */
export type StudyDay = (time: number) => number
type Moment = { readonly time: number; readonly day: number }

export function residualTimeToMs(time: unknown, convert?: ToEpochMs) {
  let ms: unknown = convert?.(time)
  if (time instanceof Date) ms ??= time.getTime()
  else if (typeof time === 'number') ms ??= Math.round(time * DAY_MS)
  else ms ??= fields(time).epochMilliseconds
  return typeof ms === 'number' && Number.isSafeInteger(ms) ? ms : undefined
}

const TIME_ERROR = 'Provide toEpochMilliseconds for this chrono time'

/** As `residualTimeToMs`, but throws on a time it cannot convert. */
export function chronoTimeToMs(time: unknown, convert?: ToEpochMs): number {
  const ms = residualTimeToMs(time, convert)
  if (ms === undefined) throw new Error(TIME_ERROR)
  return ms
}

export const dayOf = (time: number, studyDay?: StudyDay): number =>
  studyDay ? studyDay(time) : Math.floor(time / DAY_MS)

/** Days elapsed from `last` to `now`, and the whole (study) days. */
export function daysSince(last: number, now: Moment, studyDay?: StudyDay) {
  const t = (now.time - last) / DAY_MS
  return { t, days: studyDay ? now.day - studyDay(last) : Math.floor(t) }
}

export type ResidualCardId = string | number

/** A graded or manual event in the user's ordered history. */
export type ResidualRevlog<Time = ResidualTime> = {
  readonly cardId?: ResidualCardId
  readonly reviewTime: Time
  readonly rating: Rating
  readonly state?: State // before the answer
  readonly duration?: number // answer time in milliseconds
}

/** A parsed `revlogs` entry: `time` is `reviewTime` in epoch milliseconds. */
export type ResidualHistoryEntry = { readonly time: number } & {
  readonly [K in 'cardId' | 'rating' | 'state' | 'duration']: ResidualRevlog[K]
}

/** The card's previous graded answer, as far as it is known. */
export type ResidualAnswer = Pick<ResidualHistoryEntry, 'state' | 'duration'>

const isCardId = (value: unknown): value is ResidualCardId | undefined =>
  value === undefined ||
  (value !== '' && (typeof value === 'string' || Number.isFinite(value)))
const isDuration = (value: unknown): value is number | undefined =>
  value === undefined || (Number.isFinite(value) && Number(value) >= 0)
const isOneOf = <T>(values: readonly T[], value: unknown): value is T =>
  values.includes(value as T)

const DURATION_ERROR = 'Expected duration finite non-negative milliseconds'
const revlogsSchema = schemaOf(
  (
    revlogs: readonly ResidualRevlog[]
  ): readonly ResidualHistoryEntry[] | string => {
    if (!Array.isArray(revlogs)) return 'Expected revlogs to be an array'
    const entries: ResidualHistoryEntry[] = []
    for (const value of revlogs) {
      if (!isObject(value)) return 'Expected revlogs entries to be objects'
      const { cardId, rating, state, duration } = value
      const previous = entries.at(-1)
      const time = residualTimeToMs(value.reviewTime)
      if (time === undefined) return 'Expected a valid reviewTime'
      if (!isOneOf(ratings, rating)) return 'Expected a revlogs rating'
      if (state !== undefined && !isOneOf(states, state))
        return 'Expected a revlogs state'
      if (!isDuration(duration)) return DURATION_ERROR
      if (!isCardId(cardId))
        return 'Expected revlogs cardIds to be non-empty strings or finite numbers'
      if (previous && typeof cardId !== typeof previous.cardId)
        return 'Expected revlogs cardIds of one type on all entries'
      if (previous && time < previous.time)
        return 'Expected revlogs sorted by reviewTime'
      entries.push(Object.freeze({ cardId, time, rating, state, duration }))
    }
    return Object.freeze(entries)
  }
)
export const parseRevlogs = (revlogs: readonly ResidualRevlog[]) =>
  revlogsSchema.parse(revlogs)

const newCard = {
  reps: 0,
  nonSameDayReps: 0,
  lapses: 0,
  fails: 0,
  passes: 0,
  sumRatings: 0,
  firstRating: 0,
  lastRating: 0,
  prevT: 0,
  sumT: 0,
  maxT: 0,
  consecPasses: 0,
  tSinceFail: 0,
  memoryState: null as fsrs7.FSRS7State | null, // with the scheduler's weights
  defaultMemoryState: null as fsrs7.FSRS7State | null, // target card only
  lastTime: Number.NaN, // of the last counted review
  complete: true, // false when the first known review is not from New
}
/** Card history over strictly prior counted reviews (`CardAcc`). */
export type CardHistory = Readonly<typeof newCard>
export const NEW_CARD: CardHistory = Object.freeze(newCard)

/** Cross-card user state (`UserAcc`). Recall is 1 for any rating but Again. */
const newUser = {
  recall20: 0.85, // `user_ewma_recall_20`
  recall200: 0.85, // `user_ewma_recall_200`
  recall50SameDay: 0.85, // `user_mode_ewma_recall_50` within a day
  recall50LongTerm: 0.85, // and after at least one whole day
  err50: 0, // `user_ewma_fsrs_err_50`, of recall - p
  err100SameDay: 0, // `user_mode_ewma_fsrs_err_100` within a day
  err100LongTerm: 0, // and after at least one whole day
  lastScoredDay: null as number | null, // for `log_user_day_gap`
  day: null as number | null, // of the last counted review
  nthToday: 0, // counted reviews on `day`, for `log_nth_today`
}
export type UserHistory = typeof newUser
export const NEW_USER: Readonly<UserHistory> = Object.freeze(newUser)

/** `count_review`: every counted review, a card's first included. */
export function countReview(user: UserHistory, day: number): void {
  user.nthToday = user.day === day ? user.nthToday + 1 : 1
  user.day = day
}

export type ScoredReview = {
  readonly day: number
  readonly rating: number
  /** FSRS-7 retrievability before the answer, at the actual elapsed time. */
  readonly p: number
  /** Whether no whole (study) day elapsed since the card's last review. */
  readonly sameDay: boolean
}

/** `_score_user`: every counted review but a card's first. */
export function scoreUser(user: UserHistory, review: ScoredReview): void {
  const y = review.rating > 1 ? 1 : 0
  const err = y - review.p
  user.recall20 = 0.95 * user.recall20 + 0.05 * y
  user.recall200 = 0.995 * user.recall200 + 0.005 * y
  user.err50 = 0.98 * user.err50 + 0.02 * err
  if (review.sameDay) {
    user.recall50SameDay = 0.98 * user.recall50SameDay + 0.02 * y
    user.err100SameDay = 0.99 * user.err100SameDay + 0.01 * err
  } else {
    user.recall50LongTerm = 0.98 * user.recall50LongTerm + 0.02 * y
    user.err100LongTerm = 0.99 * user.err100LongTerm + 0.01 * err
  }
  user.lastScoredDay = review.day
}

export type FSRS7 = Pick<fsrs7.FSRS7Algorithm, 'curve' | 'next_state'>

/** The FSRS-7 default-weight model behind `fsrs_logit_vs_default`. */
export const defaultFSRS7 = new fsrs7.FSRS7Algorithm(
  fsrs7.FSRS7_DEFAULT_WEIGHTS,
  fsrs7.FSRS7_MODEL_BOUNDS
)

/** `_advance`: counts a review of `card`; all but its first score `user`. */
export function advance(
  card: typeof newCard,
  user: UserHistory,
  review: Moment & { readonly rating: number },
  fsrs: FSRS7,
  studyDay: StudyDay | undefined,
  isTarget: boolean
): void {
  const { day, rating } = review
  const previous = card.memoryState
  const { t, days } = previous
    ? daysSince(card.lastTime, review, studyDay)
    : { t: 0, days: 1 }
  const p = previous ? fsrs.curve(t, previous).retrievability : undefined
  if (p !== undefined) scoreUser(user, { day, rating, p, sameDay: days === 0 })
  const dt = Math.max(t, 0)
  const passed = rating > 1
  card.reps++
  card.nonSameDayReps += days > 0 ? 1 : 0
  card.lapses += dt > 0 && !passed ? 1 : 0
  card.fails += passed ? 0 : 1
  card.passes += passed ? 1 : 0
  card.sumRatings += rating
  card.firstRating ||= rating
  card.lastRating = rating
  card.prevT = dt
  card.sumT += dt
  card.maxT = Math.max(card.maxT, dt)
  card.consecPasses = passed ? card.consecPasses + 1 : 0
  card.tSinceFail = passed ? card.tSinceFail + dt : 0
  card.memoryState = fsrs.next_state(previous, t, rating, p)
  const byDefault = card.defaultMemoryState
  if (isTarget)
    card.defaultMemoryState = defaultFSRS7.next_state(byDefault, t, rating)
  card.lastTime = review.time
}

/**
 * Replays the user's counted reviews in order. Manual ratings are skipped, and
 * a review whose pre-answer state is New starts its card over. Without card
 * IDs every entry belongs to the target card.
 */
export function replayRevlogs(
  entries: readonly ResidualHistoryEntry[],
  targetId: ResidualCardId | undefined,
  fsrs: FSRS7,
  studyDay?: StudyDay
): { readonly user: UserHistory; readonly card: CardHistory | undefined } {
  const user = { ...NEW_USER }
  const cards = new Map<ResidualCardId | undefined, typeof newCard>()
  for (const { cardId, time, rating, state } of entries) {
    if (rating === Rating.Manual) continue
    let card = state === State.New ? undefined : cards.get(cardId)
    if (!card) {
      card = { ...NEW_CARD, complete: !state }
      cards.set(cardId, card)
    }
    const review = { time, day: dayOf(time, studyDay), rating }
    countReview(user, review.day)
    advance(card, user, review, fsrs, studyDay, cardId === targetId)
  }
  return { user, card: cards.get(targetId) }
}
export type ReplayedHistory = ReturnType<typeof replayRevlogs>
