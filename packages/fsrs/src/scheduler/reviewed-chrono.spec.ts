import {
  SRSOperationError,
  SRSSchemaError,
} from '@open-spaced-repetition/srs-kit'
import { defineScheduler, type Grade, Rating, State } from 'ts-fsrs'
import {
  schedulerCostAdrMiddleware,
  schedulerDesiredRetentionMiddleware,
  schedulerFuzzingMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerLeechMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
} from 'ts-fsrs/middlewares'
import { FSRS7_DEFAULT_WEIGHTS, FSRS7Model } from 'ts-fsrs/models/fsrs-7'
import { Reschedule } from 'ts-fsrs/reschedule'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import {
  DefaultScheduler,
  type DefaultSchedulerCard,
  type DefaultSchedulerRevlog,
} from './default-scheduler.js'
import { reviewedDateChrono } from './reviewed-chrono.test-utils.js'

const DAY = 86_400_000
const START = new Date('2026-03-01T08:00:00.000Z')
const at = (days: number) => new Date(START.getTime() + days * DAY)

const GRADES = [
  Rating.Good,
  Rating.Hard,
  Rating.Good,
  Rating.Easy,
  Rating.Again,
  Rating.Good,
  Rating.Good,
  Rating.Good,
]
const DAYS = [0, 2 / 1440, 0.2, 1.5, 5, 5.01, 12, 32]
const HISTORY = GRADES.map((rating, index) => ({
  rating,
  reviewTime: at(DAYS[index]),
}))
const MEMORY_KEYS = ['stability', 'stabilityFast', 'difficulty'] as const

const definition = defineScheduler({
  model: FSRS7Model,
  chrono: reviewedDateChrono,
}).use(schedulerStatsMiddleware)
const config = { weights: FSRS7_DEFAULT_WEIGHTS, fractionalDays: true }
const createScheduler = () => definition.create({ config })

type ReviewedScheduler = ReturnType<typeof createScheduler>
type ReviewedResult = ReturnType<ReviewedScheduler['review']>

describe('user-defined reviewed chrono with FSRS-7', () => {
  it('leaves the default scheduler solving 22 intervals', async () => {
    const scheduler = await DefaultScheduler()
    const solve = vi.spyOn(scheduler.model, 'nextInterval')
    let card = scheduler.newCard({ now: START })

    for (const { rating: grade, reviewTime: now } of HISTORY) {
      card = scheduler.review({ card, grade, now }).card
    }

    // The monotonic interval policy also solves the lower grades.
    expect(solve).toHaveBeenCalledTimes(22)
  })

  it('matches the default memory state without solving an interval', async () => {
    const scheduler = createScheduler()
    const scheduled = await DefaultScheduler()
    const solve = vi.spyOn(scheduler.model, 'nextInterval')
    const add = vi.spyOn(scheduler.chrono, 'add')
    let card = scheduler.newCard({ now: START })
    let scheduledCard = scheduled.newCard({ now: START })

    for (const { rating: grade, reviewTime: now } of HISTORY) {
      const result = scheduler.review({ card, grade, now })
      const expected = scheduled.review({ card: scheduledCard, grade, now })

      for (const key of MEMORY_KEYS) {
        expect(result.card[key]).toBe(expected.card[key])
        expect(result.revlog[key]).toBe(expected.revlog[key])
      }
      // No learning or relearning is scheduled, not even after Again.
      expect(result.card.state).toBe(State.Review)
      expect(result.card.lastReviewAt).toBe(now)
      expect(result.revlog.lastReviewAt).toBe(card.lastReviewAt)
      expect(result.revlog.reviewTime).toBe(now)
      for (const fields of [result.card, result.revlog]) {
        expect(fields).not.toHaveProperty('dueAt')
        expect(fields).not.toHaveProperty('scheduledDays')
      }

      card = result.card
      scheduledCard = expected.card
    }

    expect(card.reps).toBe(8)
    expect(card.lapses).toBe(1)
    expect(solve).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()

    const expected = scheduler.model.nextInterval(card, 0.9)
    solve.mockClear()
    expect(
      scheduler.nextInterval(card, 0.9, {
        card,
        grade: Rating.Good,
        elapsedDays: 0,
      })
    ).toBe(expected)
    expect(solve).toHaveBeenCalledTimes(1)
    expect(add).not.toHaveBeenCalled()
  })

  it('previews, rolls back, replays and reschedules like its reviews', () => {
    const scheduler = createScheduler()
    const initialCard = scheduler.newCard({ now: START })
    const results: ReviewedResult[] = []
    let card = initialCard

    for (const { rating: grade, reviewTime: now } of HISTORY) {
      const previews = Array.from(scheduler.preview({ card, now }))
      const preview = previews.find((item) => item.grade === grade)
      const result = scheduler.review({ card, grade, now })

      expect(previews.map((item) => item.grade)).toEqual([1, 2, 3, 4])
      expect({ card: preview?.card, revlog: preview?.revlog }).toEqual(result)
      expect(scheduler.rollback(result)).toEqual(card)

      results.push(result)
      card = result.card
    }

    expect(card).toMatchObject({ reps: 8, lapses: 1, lastReviewAt: at(32) })
    expect(scheduler.rollback(results[0]).lastReviewAt).toBeNull()
    expect(scheduler.forward({ history: HISTORY })).toEqual(results)

    const reschedule = new Reschedule(scheduler)
    const rescheduled = reschedule.reschedule({
      history: HISTORY.toReversed(),
    })
    expect(rescheduled.results).toEqual(results)
    expect(rescheduled.card).toEqual(card)
    const replay = reschedule.replay({ history: HISTORY })
    for (const key of MEMORY_KEYS) {
      expect(replay.memoryState[key]).toBeCloseTo(card[key], 10)
    }
  })

  it('ranks reviewed cards by retrievability instead of a due time', () => {
    const scheduler = createScheduler()
    const { model, chrono } = scheduler
    const first = scheduler.review({
      card: scheduler.newCard({ now: START }),
      grade: Rating.Good,
      now: START,
    }).card
    const cards = [
      { ...first, id: 'good' },
      {
        ...scheduler.review({ card: first, grade: Rating.Again, now: at(3) })
          .card,
        id: 'again',
      },
      {
        ...scheduler.review({ card: first, grade: Rating.Easy, now: at(3) })
          .card,
        id: 'easy',
      },
    ]

    const queue = (now: Date, target: number) =>
      cards
        .map((card) => ({
          id: card.id,
          r: model.forgettingCurve(
            card,
            chrono.difference(card.lastReviewAt ?? now, now)
          ),
        }))
        .filter((item) => item.r <= target)
        .sort((a, b) => a.r - b.r || a.id.localeCompare(b.id))

    // Just-reviewed cards sit near 1; the oldest review decays first.
    expect(queue(at(3), 0.95).map((item) => item.id)).toEqual(['good'])
    expect(queue(at(30), 0.9).map((item) => item.id)).toEqual(['again', 'good'])
    expect(queue(at(30), 1).map((item) => item.id)).toEqual([
      'again',
      'good',
      'easy',
    ])
  })

  it.each([
    ['cost ADR', schedulerCostAdrMiddleware],
    ['desired retention', schedulerDesiredRetentionMiddleware],
    ['fuzzing', schedulerFuzzingMiddleware],
    ['learning steps', schedulerLearningStepsMiddleware],
    ['maximum interval', schedulerMaximumIntervalMiddleware],
    ['monotonic interval', schedulerMonotonicIntervalMiddleware],
    ['scheduled days', schedulerScheduledDaysMiddleware],
  ] as const)('rejects the %s middleware', (_label, middleware) => {
    const base = defineScheduler({
      model: FSRS7Model,
      chrono: reviewedDateChrono,
    })

    // Rejected before the config is read, so each policy's own config is omitted.
    const create = () =>
      base.use(middleware).create({ config: config as never })
    expect(create).toThrow(SRSOperationError)
    expect(create).not.toThrow(SRSSchemaError)
    expect(create).toThrow(
      'needs a scheduled interval, which a chrono with a reviewed time basis does not solve'
    )
  })

  it('keeps the stats and leech middleware working', () => {
    const scheduler = definition
      .use(schedulerLeechMiddleware)
      .create({ config: { ...config, leechThreshold: 1 } })
    let card = scheduler.review({
      card: scheduler.newCard({ now: START }),
      grade: Rating.Good,
      now: START,
    }).card

    const lapsed = scheduler.review({ card, grade: Rating.Again, now: at(2) })
    expect(lapsed.card).toMatchObject({
      reps: 2,
      lapses: 1,
      state: State.Review,
      scheduleStatus: 'suspended',
    })
    card = scheduler.rollback(lapsed)
    expect(card).toMatchObject({ reps: 1, lapses: 0, scheduleStatus: 'review' })

    const forgotten = scheduler.forget({ card: lapsed.card, now: at(3) })
    expect(forgotten).toMatchObject({
      reps: 0,
      lapses: 0,
      state: State.New,
      scheduleStatus: 'new',
      lastReviewAt: null,
    })
  })

  it('types cards and revlogs without a due time or scheduled days', () => {
    type ReviewedCard = {
      stability: number
      stabilityFast: number
      difficulty: number
      state: State
      scheduleStatus: 'new' | 'learning' | 'review'
      lastReviewAt: Date | null
      reps: number
      lapses: number
    }
    type ReviewedRevlog = {
      stability: number
      stabilityFast: number
      difficulty: number
      state: State
      scheduleStatus: 'new' | 'learning' | 'review'
      rating: Grade
      lastReviewAt: Date | null
      reviewTime: Date
    }

    expectTypeOf<ReviewedResult>().toEqualTypeOf<{
      card: ReviewedCard
      revlog: ReviewedRevlog
    }>()
    expectTypeOf<
      ReturnType<ReviewedScheduler['newCard']>
    >().toEqualTypeOf<ReviewedCard>()
    expectTypeOf<
      ReturnType<ReviewedScheduler['rollback']>
    >().toEqualTypeOf<ReviewedCard>()
    expectTypeOf<ReviewedResult['card']>().not.toHaveProperty('dueAt')
    expectTypeOf<ReviewedResult['card']>().not.toHaveProperty('scheduledDays')
    expectTypeOf<ReviewedResult['revlog']>().not.toHaveProperty('dueAt')
    expectTypeOf<ReviewedResult['revlog']>().not.toHaveProperty('scheduledDays')
    expectTypeOf<
      ReturnType<ReviewedScheduler['nextInterval']>
    >().toEqualTypeOf<number>()
  })

  it('keeps the default preset fields required', () => {
    type Card = DefaultSchedulerCard<'FSRS-7'> | DefaultSchedulerCard<'FSRS-6'>
    type Revlog =
      | DefaultSchedulerRevlog<'FSRS-7'>
      | DefaultSchedulerRevlog<'FSRS-6'>

    expectTypeOf<Card['dueAt']>().toEqualTypeOf<Date>()
    expectTypeOf<Card['lastReviewAt']>().toEqualTypeOf<Date | null>()
    expectTypeOf<Card['scheduledDays']>().toEqualTypeOf<number>()
    expectTypeOf<Revlog['dueAt']>().toEqualTypeOf<Date>()
    expectTypeOf<Revlog['lastReviewAt']>().toEqualTypeOf<Date | null>()
    expectTypeOf<Revlog['reviewTime']>().toEqualTypeOf<Date>()
    expectTypeOf<Revlog['scheduledDays']>().toEqualTypeOf<number>()
  })
})
