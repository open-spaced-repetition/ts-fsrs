import { roundTo } from 'ts-fsrs'
import { FSRS7_MODEL_BOUNDS, FSRS7Algorithm } from 'ts-fsrs/models/fsrs-7'
import { describe, expect, it } from 'vitest'
import { fixture, history38 } from './__fixtures__/test-utils.js'
import {
  applySessionReview,
  createSessionState,
  predictNow,
  RESIDUAL_FEATURE_NAMES,
  type ResidualPrediction,
  type ResidualRevlog,
  type ResidualSessionReview,
  type ResidualSessionState,
  rebuildSessionState,
  replayCard,
  residualConfigSchema,
} from './index.js'
import * as post from './post.js'
import { predictMargin } from './xgboost.js'

type NowPrediction = {
  /** Base features followed by the previous answer’s history columns. */
  readonly features: readonly (number | null)[]
  readonly baseLogit: number
  readonly delta: number
  readonly calibratedLogit: number
  readonly calibratedP: number
}

type Review = {
  readonly index: number
  /** Elapsed days since the card's last review; 0 for a first review. */
  readonly t: number
  readonly day: number
  /** FSRS-7 retrievability before the answer; null for a first review. */
  readonly pBefore: number | null
  /** Null for a first review. */
  readonly now: NowPrediction | null
}

type Variant = {
  readonly weights: readonly number[]
  readonly alpha: number
  readonly reviews: readonly Review[]
}

type Reference = {
  readonly featureNames: readonly string[]
  readonly stream: readonly {
    readonly cardId: string
    readonly time: number
    readonly rating: number
    readonly state?: number
    readonly duration?: number
  }[]
  readonly variants: readonly Variant[]
}

const reference = fixture('history-reference.json') as Reference
const [variant] = reference.variants
const { stream } = reference
const revlogs = stream.map(
  ({ time, ...entry }) =>
    ({ ...entry, reviewTime: new Date(time) }) as ResidualRevlog
)
const unroundedBuild = roundTo(1.234567891, 8) === 1.234567891

const BASE = RESIDUAL_FEATURE_NAMES.length

describe('Python review-time parity (predictNow, 38 columns)', () => {
  const fsrs = new FSRS7Algorithm(variant.weights, FSRS7_MODEL_BOUNDS)
  const booster = residualConfigSchema.parse({
    model: history38,
    alpha: variant.alpha,
  })

  type Visit = {
    readonly review: Review
    readonly time: Date
    readonly snapshot: ReturnType<typeof replayCard>
    /** The session before this review: what predictNow reads. */
    readonly session: ResidualSessionState
    /** The session right after this card's previous review. */
    readonly scheduled: ResidualSessionState | undefined
    readonly prediction: ResidualPrediction | undefined
  }

  /**
   * The graded reviews in order. The session advances by `applySessionReview`
   * with each prediction's own retrievability; a first review only counts.
   */
  function visitReviews(): Visit[] {
    const visits: Visit[] = []
    const cards = new Map<string, ResidualRevlog[]>()
    const scheduledAt = new Map<string, ResidualSessionState>()
    let session = createSessionState()
    let k = 0
    stream.forEach((entry, index) => {
      const own = cards.get(entry.cardId) ?? []
      cards.set(entry.cardId, own)
      if (entry.rating !== 0) {
        const review = variant.reviews[k++]
        expect(review.index).toBe(index)
        const time = new Date(entry.time)
        const snapshot = replayCard(own, fsrs)
        const prediction =
          snapshot &&
          predictNow({ snapshot, now: time, session, fsrs, booster })
        const scheduled = scheduledAt.get(entry.cardId)
        visits.push({ review, time, snapshot, session, scheduled, prediction })
        const counted: ResidualSessionReview = prediction
          ? {
              day: review.day,
              rating: entry.rating,
              p: prediction.baseP,
              sameDay: Math.floor(prediction.deltaT) === 0,
            }
          : { day: review.day, rating: entry.rating }
        session = applySessionReview(session, counted).nextState
        scheduledAt.set(entry.cardId, session)
      }
      own.push(revlogs[index])
    })
    expect(k).toBe(variant.reviews.length)
    return visits
  }

  it('keeps the O(1) session equal to a full replay before every review', () => {
    for (const { review, session } of visitReviews()) {
      expect(session).toEqual(
        rebuildSessionState(revlogs.slice(0, review.index), fsrs)
      )
    }
  })

  /** One float32 step at `x`: the gap a flipped float32 rounding leaves. */
  const float32Ulp = (x: number) =>
    2 ** (Math.floor(Math.log2(Math.abs(Math.fround(x)))) - 23)

  // ts-fsrs rounds memory states to 8 decimals (unless built without
  // rounding), so p differs from the unrounded reference by ~1e-8: rarely
  // enough to move the float32 base margin by one step.
  it('matches features, deltas and calibrated recall of the reference', () => {
    const gaps = {
      predictions: 0,
      features: 0,
      float32Equal: 0,
      historyMismatches: 0,
      p: 0,
      baseEqual: 0,
      baseSteps: 0,
      calibratedP: 0,
    }
    for (const { review, prediction } of visitReviews()) {
      const expected = review.now
      if (expected === null || prediction === undefined) {
        expect(prediction).toBeUndefined()
        expect(expected).toBeNull()
        continue
      }
      gaps.predictions++
      expect(prediction.deltaT).toBe(review.t)
      expect(prediction.features).toHaveLength(expected.features.length)
      let float32Equal = true
      prediction.features.forEach((value, index) => {
        const reference = expected.features[index] ?? Number.NaN
        if (index >= BASE) {
          if (!Object.is(Math.fround(value), reference)) {
            gaps.historyMismatches++
          }
          return
        }
        gaps.features = Math.max(gaps.features, Math.abs(value - reference))
        float32Equal &&= Math.fround(value) === Math.fround(reference)
      })
      if (float32Equal) gaps.float32Equal++
      gaps.p = Math.max(gaps.p, Math.abs(prediction.baseP - review.pBefore!))
      // The booster's correction is bit-identical on every review.
      expect(prediction.deltaLogit).toBe(expected.delta)
      const step = Math.abs(prediction.baseLogit - expected.baseLogit)
      if (step === 0) gaps.baseEqual++
      gaps.baseSteps = Math.max(
        gaps.baseSteps,
        step / float32Ulp(expected.baseLogit)
      )
      expect(prediction.calibratedLogit - prediction.baseLogit).toBe(
        expected.calibratedLogit - expected.baseLogit
      )
      gaps.calibratedP = Math.max(
        gaps.calibratedP,
        Math.abs(prediction.calibratedP - expected.calibratedP)
      )
    }
    console.log(
      `[parity predictNow, ${unroundedBuild ? 'unrounded' : '8-decimal'} states] ` +
        `predictions=${gaps.predictions} features max|d|=${gaps.features.toExponential(2)} ` +
        `float32-equal=${gaps.float32Equal}/${gaps.predictions} ` +
        `history mismatches=${gaps.historyMismatches} p max|d|=${gaps.p.toExponential(2)} ` +
        `delta equal=${gaps.predictions}/${gaps.predictions} ` +
        `base equal=${gaps.baseEqual}/${gaps.predictions} ` +
        `calibratedP max|d|=${gaps.calibratedP.toExponential(2)}`
    )
    expect(gaps.predictions).toBe(173)
    expect(gaps.historyMismatches).toBe(0)
    const tolerance = unroundedBuild ? 1e-12 : 1e-6
    expect(gaps.features).toBeLessThan(tolerance)
    expect(gaps.p).toBeLessThan(tolerance)
    expect(gaps.calibratedP).toBeLessThan(tolerance)
    expect(gaps.baseSteps).toBeLessThanOrEqual(unroundedBuild ? 0 : 1)
  })

  it('reproduces every stage from the review-time inputs of the reference', () => {
    const exact = { base: 0, delta: 0, calibratedLogit: 0, calibratedP: 0 }
    let worst = 0
    for (const { pBefore, now } of variant.reviews) {
      if (now === null) continue
      if (Math.fround(post.logit(pBefore!)) === now.baseLogit) exact.base++
      const x = now.features.map((value) => value ?? Number.NaN)
      const margin = predictMargin(booster.model, x, now.baseLogit)
      if (variant.alpha * (margin - now.baseLogit) === now.delta) exact.delta++
      const calibrated = now.baseLogit + now.delta
      if (calibrated === now.calibratedLogit) exact.calibratedLogit++
      const p = post.clipProbability(post.sigmoid(calibrated))
      if (Math.abs(p - now.calibratedP) <= Number.EPSILON) exact.calibratedP++
      worst = Math.max(worst, Math.abs(p - now.calibratedP))
    }
    // V8's Math.exp and CPython's math.exp may round apart by one ulp.
    expect(worst).toBeLessThanOrEqual(Number.EPSILON)
    expect(exact).toEqual({
      base: 173,
      delta: 173,
      calibratedLogit: 173,
      calibratedP: 173,
    })
  })

  it('moves with the session: a scheduling-time session changes the deltas', () => {
    const changed = { deltas: 0, scored: 0 }
    for (const { time, snapshot, scheduled, prediction } of visitReviews()) {
      if (!snapshot || !scheduled || !prediction) continue
      changed.scored++
      const stale = predictNow({
        snapshot,
        now: time,
        session: scheduled,
        fsrs,
        booster,
      })
      expect(stale.baseP).toBe(prediction.baseP)
      if (stale.deltaLogit !== prediction.deltaLogit) changed.deltas++
    }
    expect(changed.scored).toBe(173)
    expect(changed.deltas).toBeGreaterThan(0)
  })
})
