import { defineScheduler } from '@open-spaced-repetition/srs-kit'
import { dateChrono } from '@open-spaced-repetition/srs-kit/chrono/date'
import { Rating, State } from 'ts-fsrs'
import {
  FSRS7_DEFAULT_WEIGHTS,
  FSRS7_MODEL_BOUNDS,
  FSRS7Algorithm,
  FSRS7Model,
} from 'ts-fsrs/models/fsrs-7'
import { describe, expect, it } from 'vitest'
import {
  baseline36,
  history38,
  historyBooster,
  UNIT,
} from './__fixtures__/test-utils.js'
import {
  createResidualMiddleware,
  createSessionState,
  predictNow,
  RESIDUAL_HISTORY_NAMES,
  type ResidualCandidate,
  type ResidualCardSnapshot,
  type ResidualRankOptions,
  type ResidualRevlog,
  rankQueue,
  rebuildSessionState,
  replayCard,
  residualConfigSchema,
} from './index.js'
import { clipProbability, logit, sigmoid } from './post.js'

const DAY = 86_400_000
const HOUR = 3_600_000
const t0 = Date.UTC(2026, 3, 1, 9)
const at = (days: number) => new Date(t0 + days * DAY)
const fsrs = new FSRS7Algorithm(FSRS7_DEFAULT_WEIGHTS, FSRS7_MODEL_BOUNDS)
const booster = (model: unknown, alpha = 1) =>
  residualConfigSchema.parse({ model, alpha })
const sessionBooster = booster(history38)

/** Card `id` reviewed on `days`, the first from New, rated `ratings`. */
function revlogsOf(
  id: string,
  days: readonly number[],
  ratings: readonly Rating[] = days.map(() => Rating.Good)
): ResidualRevlog[] {
  return days.map((day, index) => ({
    cardId: id,
    reviewTime: at(day),
    rating: ratings[index],
    state: index === 0 ? State.New : State.Review,
    duration: 4000 + 1000 * index,
  }))
}

const cards = {
  fresh: revlogsOf('fresh', [0, 0.01, 2, 7]),
  lapsed: revlogsOf(
    'lapsed',
    [0, 3, 9],
    [Rating.Good, Rating.Again, Rating.Good]
  ),
  mature: revlogsOf('mature', [-60, -50, -30, 0]),
  overdue: revlogsOf('overdue', [0, 1, 3, 4]),
  easy: revlogsOf('easy', [0, 4, 12], [Rating.Easy, Rating.Easy, Rating.Easy]),
}
const stream = Object.values(cards)
  .flat()
  .sort(
    (left, right) =>
      (left.reviewTime as Date).getTime() - (right.reviewTime as Date).getTime()
  )
const now = at(15)
const session = rebuildSessionState(stream, fsrs)
const snapshot = (revlogs: readonly ResidualRevlog[]) => {
  const card = replayCard(revlogs, fsrs)
  if (card === undefined) throw new Error('Expected a snapshot')
  return card
}
const lapsed = snapshot(cards.lapsed)

describe('replayCard', () => {
  it('snapshots the counted reviews and the last graded one', () => {
    const revlogs = [
      ...cards.lapsed,
      { cardId: 'lapsed', reviewTime: at(10), rating: Rating.Manual },
    ]
    const card = snapshot(revlogs)
    expect(card).toEqual(lapsed)
    expect(card.history.reps).toBe(3)
    expect(card.history.lapses).toBe(1)
    expect(card.history.lastTime).toBe(at(9).getTime())
    expect(card.lastReview).toMatchObject({
      rating: Rating.Good,
      state: State.Review,
      duration: 6000,
    })
    expect(Object.isFrozen(card)).toBe(true)
    // Without IDs the same reviews give the same snapshot.
    const unkeyed = cards.lapsed.map(({ cardId: _, ...entry }) => entry)
    expect(replayCard(unkeyed, fsrs)?.history).toEqual(card.history)
  })

  it('has no snapshot without a complete history', () => {
    expect(replayCard([], fsrs)).toBeUndefined()
    expect(
      replayCard(
        [{ cardId: 'x', reviewTime: at(0), rating: Rating.Manual }],
        fsrs
      )
    ).toBeUndefined()
    const truncated = cards.lapsed.map((entry, index) =>
      index === 0 ? { ...entry, state: State.Review } : entry
    )
    expect(replayCard(truncated, fsrs)).toBeUndefined()
  })

  it('starts the card over at a New review', () => {
    const relearned = [...cards.lapsed, ...revlogsOf('lapsed', [11, 12])]
    expect(snapshot(relearned).history).toEqual(
      snapshot(revlogsOf('lapsed', [11, 12])).history
    )
  })

  it('rejects the revlogs of several cards', () => {
    expect(() => replayCard(stream, fsrs)).toThrow(
      'Expected the revlogs of one card'
    )
  })
})

describe('predictNow', () => {
  it('calibrates recall using the review-time base margin', () => {
    const prediction = predictNow({
      snapshot: lapsed,
      now,
      session,
      fsrs,
      booster: sessionBooster,
    })
    const { deltaT, baseP, baseLogit, deltaLogit, calibratedLogit } = prediction
    expect(deltaT).toBe(6)
    expect(baseP).toBe(
      fsrs.curve(6, lapsed.history.memoryState!).retrievability
    )
    expect(baseLogit).toBe(Math.fround(logit(baseP)))
    expect(calibratedLogit).toBe(baseLogit + deltaLogit)
    expect(prediction.calibratedP).toBe(
      clipProbability(sigmoid(calibratedLogit))
    )
    expect(prediction.features[0]).toBe(logit(baseP))
    expect(prediction.features[10]).toBe(Math.log(6 + 1e-5))
  })

  it('reads the session as it is before this review', () => {
    const day = Math.floor(now.getTime() / DAY)
    // Two counted reviews earlier today; the last scored one four days ago.
    const today = { ...session, day, nthToday: 2, lastScoredDay: day - 4 }
    const { features } = predictNow({
      snapshot: lapsed,
      now,
      session: today,
      fsrs,
      booster: sessionBooster,
    })
    expect(features[28]).toBe(Math.log(3))
    expect(features[29]).toBe(Math.log1p(4))
    const yesterday = { ...today, day: day - 1 }
    const fresh = predictNow({
      snapshot: lapsed,
      now,
      session: yesterday,
      fsrs,
      booster: sessionBooster,
    })
    expect(fresh.features[28]).toBe(Math.log(1))
    expect(fresh.features.subarray(31)).toEqual(features.subarray(31))
  })

  it('moves with the fresh user stream, not with the card alone', () => {
    const stale = { ...createSessionState(), recall20: 0.8 }
    const fresh = predictNow({
      snapshot: lapsed,
      now,
      session,
      fsrs,
      booster: sessionBooster,
    })
    const old = predictNow({
      snapshot: lapsed,
      now,
      session: stale,
      fsrs,
      booster: sessionBooster,
    })
    expect(old.baseP).toBe(fresh.baseP)
    expect(old.features.subarray(0, 28)).toEqual(fresh.features.subarray(0, 28))
    expect(old.calibratedP).not.toBe(fresh.calibratedP)
  })

  it('reads the last graded review in the history columns', () => {
    const [STATE, DURATION] = RESIDUAL_HISTORY_NAMES
    const units = (card: ResidualCardSnapshot, columns = [STATE, DURATION]) =>
      predictNow({
        snapshot: card,
        now,
        session,
        fsrs,
        booster: booster(historyBooster(columns)),
      }).deltaLogit / UNIT
    // Review (2) adds 3; 6000 ms (log1p 8.7) adds 32.
    expect(units(lapsed)).toBe(3 + 32)
    const { state: _, duration: __, ...last } = cards.lapsed[2]
    const unknown = snapshot([...cards.lapsed.slice(0, 2), last])
    // A missing state adds 5 and a missing duration 8.
    expect(units(unknown)).toBe(5 + 8)
    const zero = snapshot([
      ...cards.lapsed.slice(0, 2),
      { ...cards.lapsed[2], state: State.Relearning, duration: 0 },
    ])
    expect(units(zero)).toBe(4 + 16)
    expect(units(zero, [STATE])).toBe(4)
    expect(units(zero, [DURATION])).toBe(16)
  })

  it('applies a 36-column booster and alpha', () => {
    const constant = predictNow({
      snapshot: lapsed,
      now,
      session,
      fsrs,
      booster: booster(baseline36(0.25)),
    })
    expect(constant.features).toHaveLength(36)
    expect(constant.deltaLogit).toBe(0.25)
    const half = predictNow({
      snapshot: lapsed,
      now,
      session,
      fsrs,
      booster: booster(baseline36(0.25), 0.5),
    })
    expect(half.deltaLogit).toBe(0.125)
    const off = predictNow({
      snapshot: lapsed,
      now,
      session,
      fsrs,
      booster: booster(history38, 0),
    })
    expect(off.deltaLogit).toBe(0)
    expect(off.calibratedP).toBe(clipProbability(sigmoid(off.baseLogit)))
  })

  it('uses study days for the day features', () => {
    // With a 04:00 rollover, 03:50 and 04:10 are 20 minutes but a day apart.
    const hours = (h: number) => new Date(t0 + h * HOUR)
    const revlogs: ResidualRevlog[] = [
      { reviewTime: hours(0), rating: Rating.Good, state: State.New },
      { reviewTime: hours(18 + 50 / 60), rating: Rating.Good },
    ]
    const later = hours(19 + 10 / 60)
    const studyDay = (time: number) => Math.floor((time - 4 * HOUR) / DAY)
    const utc = predictNow({
      snapshot: snapshot(revlogs),
      now: later,
      session,
      fsrs,
      booster: sessionBooster,
    })
    const local = predictNow({
      snapshot: replayCard(revlogs, fsrs, studyDay)!,
      now: later,
      session: rebuildSessionState(stream, fsrs, studyDay),
      fsrs,
      booster: sessionBooster,
      studyDay,
    })
    expect(utc.deltaT).toBe(local.deltaT)
    expect(utc.deltaT).toBeLessThan(1 / 60)
    expect(utc.features[11]).toBe(1)
    expect(local.features[11]).toBe(0)
  })

  it('accepts epoch days and epochMilliseconds for now', () => {
    const prediction = predictNow({
      snapshot: lapsed,
      now,
      session,
      fsrs,
      booster: sessionBooster,
    })
    expect(
      predictNow({
        snapshot: lapsed,
        now: now.getTime() / DAY,
        session,
        fsrs,
        booster: sessionBooster,
      })
    ).toEqual(prediction)
    expect(
      predictNow({
        snapshot: lapsed,
        now: { epochMilliseconds: now.getTime() },
        session,
        fsrs,
        booster: sessionBooster,
      })
    ).toEqual(prediction)
  })

  it('rejects a history after now and an invalid now', () => {
    expect(() =>
      predictNow({
        snapshot: lapsed,
        now: at(8),
        session,
        fsrs,
        booster: sessionBooster,
      })
    ).toThrow('Residual card history cannot contain reviews after now')
    expect(() =>
      predictNow({
        snapshot: lapsed,
        now: new Date(Number.NaN),
        session,
        fsrs,
        booster: sessionBooster,
      })
    ).toThrow('Expected now')
  })
})

describe('rankQueue', () => {
  const candidates: ResidualCandidate<{ readonly id: string }>[] =
    Object.entries(cards).map(([id, revlogs]) =>
      Object.freeze({
        card: Object.freeze({ id }),
        snapshot: snapshot(revlogs),
      })
    )
  const options = { now, session, fsrs, booster: sessionBooster } as const
  const ids = (ranked: readonly { card: { id: string } }[]) =>
    ranked.map(({ card }) => card.id)
  const recall = (id: string) =>
    predictNow({
      ...options,
      snapshot: candidates.find(({ card }) => card.id === id)!.snapshot,
    }).calibratedP

  it('puts the lowest calibrated recall first without touching the cards', () => {
    const before = structuredClone(candidates)
    const ranked = rankQueue(candidates, options)
    expect(candidates).toEqual(before)
    expect(ranked).toHaveLength(candidates.length)
    const scores = ranked.map(({ score }) => score)
    expect(scores).toEqual([...scores].sort((a, b) => a - b))
    for (const { card, prediction, score } of ranked) {
      expect(candidates.some((candidate) => candidate.card === card)).toBe(true)
      expect(score).toBe(prediction.calibratedP)
      expect(score).toBe(recall(card.id))
    }
    expect(
      rankQueue(candidates, { ...options, mode: 'lowest-retrievability' })
    ).toEqual(ranked)
  })

  it('ranks by the distance to a target retention', () => {
    const target = recall('easy') - 1e-3
    const ranked = rankQueue(candidates, {
      ...options,
      mode: 'target-retention',
      targetRetention: target,
    })
    expect(ranked[0].card.id).toBe('easy')
    for (const { prediction, score } of ranked) {
      expect(score).toBe(Math.abs(prediction.calibratedP - target))
    }
    const scores = ranked.map(({ score }) => score)
    expect(scores).toEqual([...scores].sort((a, b) => a - b))
  })

  it('pulls only cards at or below the threshold', () => {
    const all = rankQueue(candidates, options)
    const threshold = all[2].score
    const pulled = rankQueue(candidates, {
      ...options,
      pullThreshold: threshold,
    })
    expect(ids(pulled)).toEqual(ids(all.slice(0, 3)))
    // Closest below the target first: pull at the target, rank by distance.
    const below = rankQueue(candidates, {
      ...options,
      mode: 'target-retention',
      targetRetention: threshold,
      pullThreshold: threshold,
    })
    expect(ids(below)).toEqual(ids(all.slice(0, 3).toReversed()))
    expect(rankQueue(candidates, { ...options, pullThreshold: 0 })).toEqual([])
    expect(rankQueue([], options)).toEqual([])
  })

  it('keeps the candidates order on equal scores', () => {
    const [first] = candidates
    const twins = [
      { card: { id: 'one' }, snapshot: first.snapshot },
      { card: { id: 'two' }, snapshot: first.snapshot },
    ]
    expect(ids(rankQueue(twins, options))).toEqual(['one', 'two'])
    expect(ids(rankQueue(twins.toReversed(), options))).toEqual(['two', 'one'])
  })

  it.each([
    [{ mode: 'target-retention', targetRetention: 1 }, 'targetRetention'],
    [{ mode: 'target-retention', targetRetention: 0 }, 'targetRetention'],
    [{ pullThreshold: Number.NaN }, 'pullThreshold'],
    [{ pullThreshold: 1.5 }, 'pullThreshold'],
    [{ mode: 'nearest' }, 'Unknown residual rank mode'],
  ])('rejects %o', (extra, message) => {
    expect(() =>
      rankQueue(candidates, { ...options, ...extra } as ResidualRankOptions)
    ).toThrow(message)
  })
})
describe('residual scheduler config', () => {
  const shared = booster(baseline36(0.25), 0.5)
  const scheduler = defineScheduler({
    model: FSRS7Model,
    chrono: dateChrono,
  }).use(createResidualMiddleware(shared))
  const config = { weights: FSRS7_DEFAULT_WEIGHTS }

  it('isolates overrides and falls back to the shared booster', () => {
    const off = scheduler.create({ config: { ...config, alpha: 0 } })
    const custom = scheduler.create({ config: { ...config, alpha: 1.5 } })
    const fallback = scheduler.create({ config })
    const predict = (core: typeof off) =>
      predictNow({
        snapshot: snapshot(cards.lapsed),
        now,
        session,
        fsrs: core.model.algorithm,
        booster: core.config.residualBooster,
      })
    const prior = predict(off)
    expect(prior.calibratedLogit).toBe(prior.baseLogit)
    expect(prior.calibratedP).toBe(clipProbability(sigmoid(prior.baseLogit)))
    expect(predict(custom).deltaLogit).toBe(0.375)
    expect(predict(fallback).deltaLogit).toBe(0.125)
    expect(shared.alpha).toBe(0.5)
  })

  it.each([NaN, Infinity, -Infinity, -1])('rejects alpha %s', (alpha) => {
    expect(() => scheduler.create({ config: { ...config, alpha } })).toThrow()
  })
})
