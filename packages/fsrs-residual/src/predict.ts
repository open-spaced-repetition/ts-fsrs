import { Rating } from 'ts-fsrs'
import * as history from './history.js'
import type { ResidualBooster } from './post.js'
import { clipProbability, evaluate, sigmoid } from './post.js'
import type { ResidualSessionState } from './session.js'

/**
 * Replays one card's revlogs, oldest first, for `predictNow`. Undefined
 * without a counted review, or when the first known one is not from New. Skip
 * New cards: `forget()` writes no revlog, so they would replay to old memory.
 */
export function replayCard(
  revlogs: readonly history.ResidualRevlog[],
  fsrs: history.FSRS7,
  studyDay?: history.StudyDay
) {
  const entries = history.parseRevlogs(revlogs)
  const cardId = entries[0]?.cardId
  if (entries.some((entry) => entry.cardId !== cardId))
    throw new Error('Expected the revlogs of one card')
  const { card } = history.replayRevlogs(entries, cardId, fsrs, studyDay)
  const lastReview = entries.findLast(({ rating }) => rating !== Rating.Manual)
  if (!card?.complete || !lastReview) return undefined
  return Object.freeze({ history: Object.freeze(card), lastReview })
}
export type ResidualCardSnapshot = NonNullable<ReturnType<typeof replayCard>>

export interface ResidualPredictOptions {
  readonly now: history.ResidualTime
  /** The user's review stream before `now`. */
  readonly session: ResidualSessionState
  /** The scheduler's FSRS-7 algorithm, e.g. `scheduler.model.algorithm`. */
  readonly fsrs: history.FSRS7
  /** From `residualConfigSchema`. */
  readonly booster: ResidualBooster
  readonly studyDay?: history.StudyDay
}

export interface ResidualPredictInput extends ResidualPredictOptions {
  readonly snapshot: ResidualCardSnapshot
}

/** `predictNow` for any card, with what cards share resolved once. */
function createPredictor(options: ResidualPredictOptions) {
  const { session, fsrs, booster, studyDay } = options
  const time = history.residualTimeToMs(options.now)
  if (time === undefined)
    throw new Error('Expected now as a Date, epoch days or epochMilliseconds')
  const now = { time, day: history.dayOf(time, studyDay) }
  // The session has not counted this review yet.
  const nthToday = session.day === now.day ? session.nthToday + 1 : 1
  return ({ history: card, lastReview }: ResidualCardSnapshot) => {
    if (card.lastTime > time)
      throw new Error('Residual card history cannot contain reviews after now')
    const { t, days } = history.daysSince(card.lastTime, now, studyDay)
    const review = [card, session, t, nthToday, now.day, fsrs, days] as const
    const base = evaluate(booster, lastReview, review)
    const calibratedLogit = base.baseLogit + base.deltaLogit
    const calibratedP = clipProbability(sigmoid(calibratedLogit))
    return { ...base, deltaT: t, calibratedLogit, calibratedP }
  }
}

/** Predicts recall at the requested review time. */
export const predictNow = (input: ResidualPredictInput) =>
  createPredictor(input)(input.snapshot)
export type ResidualPrediction = Readonly<ReturnType<typeof predictNow>>

export interface ResidualCandidate<Card> {
  readonly card: Card
  readonly snapshot: ResidualCardSnapshot
}

export interface ResidualRankedCard<Card> {
  readonly card: Card
  readonly prediction: ResidualPrediction
  readonly score: number
}

/** The score is `calibratedP`, or its distance to `targetRetention`. */
export type ResidualRankOptions = ResidualPredictOptions & {
  /** Keeps only cards whose `calibratedP` is at most this: dynamic pull. */
  readonly pullThreshold?: number
} & (
    | { readonly mode?: 'lowest-retrievability' }
    | { readonly mode: 'target-retention'; readonly targetRetention: number }
  )

/** Ranks candidates by `predictNow`, lowest score first and ties in order. */
export function rankQueue<Card>(
  candidates: readonly ResidualCandidate<Card>[],
  options: ResidualRankOptions
): ResidualRankedCard<Card>[] {
  const { mode = 'lowest-retrievability', pullThreshold = 1 } = options
  const isTargeted = options.mode === 'target-retention'
  // The lowest recall is the closest to 0.
  const target = isTargeted ? options.targetRetention : 0
  if (isTargeted && !(target > 0 && target < 1))
    throw new Error('Expected targetRetention in (0, 1)')
  if (!isTargeted && mode !== 'lowest-retrievability')
    throw new Error(`Unknown residual rank mode ${String(mode)}`)
  if (!(pullThreshold >= 0 && pullThreshold <= 1))
    throw new Error('Expected pullThreshold in [0, 1]')
  if (!candidates.length) return []
  const predict = createPredictor(options)
  return candidates
    .map(({ card, snapshot }) => {
      const prediction = predict(snapshot)
      const score = Math.abs(prediction.calibratedP - target)
      return { card, prediction, score }
    })
    .filter(({ prediction }) => !(prediction.calibratedP > pullThreshold))
    .sort((left, right) => left.score - right.score)
}
