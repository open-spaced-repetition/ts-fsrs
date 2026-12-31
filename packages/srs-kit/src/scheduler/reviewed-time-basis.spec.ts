import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { defineChrono } from '@/chrono/define-chrono.js'
import { dateChrono } from '@/chrono/presets/date/chrono.js'
import { numericChrono } from '@/chrono/presets/numeric/chrono.js'
import { temporalInstantChrono } from '@/chrono/presets/temporal-instant/chrono.js'
import { reviewedDateChrono } from '@/chrono/reviewed-date.test.js'
import { defineMiddleware } from '@/middleware/index.js'
import { schedulerIntervalMiddleware } from '@/middleware/interval/middleware.js'
import { schedulerStatsMiddleware } from '@/middleware/stats/index.js'
import { SM2Model } from '@/model/sm2.test.js'
import {
  SM2_SIX_GRADE_DEFAULT_WEIGHTS,
  SM2SixGradeModel,
} from '@/model/sm2-six-grade.test.js'
import { type Grade, Rating, State } from '@/primitives/index.js'
import type { ScheduleStatus } from '@/primitives/status.js'
import { SRSOperationError, SRSSchemaError } from '@/schema/index.js'
import { defineScheduler } from './define-scheduler.js'
import type {
  SchedulerCardInputOf,
  SchedulerCardOf,
  SchedulerRevlogOf,
} from './infer.js'
import { config } from './scheduler.test.js'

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

const reviewedDefinition = defineScheduler({
  model: SM2Model,
  chrono: reviewedDateChrono,
}).use(schedulerStatsMiddleware)
const reviewedConfig = { ...config, fractionalDays: true }
const createReviewedCore = () =>
  reviewedDefinition.create({ config: reviewedConfig })

const dateDefinition = defineScheduler({ model: SM2Model, chrono: dateChrono })
const temporalDefinition = defineScheduler({
  model: SM2Model,
  chrono: temporalInstantChrono,
})
const numericDefinition = defineScheduler({
  model: SM2Model,
  chrono: numericChrono,
})

const expectSchemaError = (run: () => unknown, message: string) => {
  expect(run).toThrow(SRSSchemaError)
  expect(run).toThrow(message)
}

/** A usage error: an SRSOperationError that is not a schema error. */
const expectOperationError = (run: () => unknown, message: string) => {
  expect(run).toThrow(SRSOperationError)
  expect(run).not.toThrow(SRSSchemaError)
  expect(run).toThrow(message)
}

const elapsedDaysProbe = (elapsedDays: number[]) =>
  defineMiddleware({
    name: Symbol('test.elapsed-days'),
    handlers: {
      review(ctx, next) {
        elapsedDays.push(ctx.elapsedDays)
        next()
      },
    },
  })

describe('scheduler with a reviewed time basis', () => {
  it('reviews without solving an interval or adding days', () => {
    const core = createReviewedCore()
    const scheduled = dateDefinition.create({ config: reviewedConfig })
    const solve = vi.spyOn(core.model, 'nextInterval')
    const add = vi.spyOn(core.chrono, 'add')

    let card = core.newCard({ now: START })
    let scheduledCard = scheduled.newCard({ now: START })
    expect(card).toEqual({
      interval: 0,
      easeFactor: 2.5,
      reviewStep: 0,
      state: State.New,
      scheduleStatus: 'new',
      lastReviewAt: null,
      reps: 0,
      lapses: 0,
    })

    for (const { rating: grade, reviewTime: now } of HISTORY) {
      const result = core.review({ card, grade, now })
      const expected = scheduled.review({ card: scheduledCard, grade, now })
      const { interval, easeFactor, reviewStep } = expected.card

      expect(result.card).toMatchObject({ interval, easeFactor, reviewStep })
      expect(result.card.lastReviewAt).toBe(now)
      expect(result.card.state).toBe(State.Review)
      expect(result.card.scheduleStatus).toBe('review')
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
  })

  it('still answers an explicit interval query without advancing the card', () => {
    const core = createReviewedCore()
    const { card } = core.review({
      card: core.newCard({ now: START }),
      grade: Rating.Good,
      now: START,
    })
    const before = { ...card }
    const expected = core.model.nextInterval(card, 0.9)
    const solve = vi.spyOn(core.model, 'nextInterval')
    const add = vi.spyOn(core.chrono, 'add')

    const days = core.nextInterval(card, 0.9, {
      card,
      grade: Rating.Good,
      elapsedDays: 0,
    })

    expect(days).toBe(expected)
    expect(solve).toHaveBeenCalledTimes(1)
    expect(add).not.toHaveBeenCalled()
    expect(card).toEqual(before)
  })

  it('previews, rolls back and replays like the reviews it records', () => {
    const core = createReviewedCore()
    const initialCard = core.newCard({ now: START })
    const results = []
    let card = initialCard

    for (const { rating: grade, reviewTime: now } of HISTORY) {
      const previews = Array.from(core.preview({ card, now }))
      expect(previews.map((item) => item.grade)).toEqual(core.ratings.preview)
      const preview = previews.find((item) => item.grade === grade)
      const result = core.review({ card, grade, now })

      expect({ card: preview?.card, revlog: preview?.revlog }).toEqual(result)
      expect(core.rollback(result)).toEqual(card)

      results.push(result)
      card = result.card
    }

    expect(core.rollback(results[0]).lastReviewAt).toBeNull()
    expect(core.forward({ history: HISTORY })).toEqual(results)
    expect(
      core.forward({ history: HISTORY.slice(3), initialCard: results[2].card })
    ).toEqual(results.slice(3))
    expect(
      results.reduceRight((current, { revlog }) => {
        return core.rollback({ card: current, revlog })
      }, card)
    ).toEqual({ ...initialCard, lastReviewAt: null })
  })

  it.each([
    { fractionalDays: true, sameDay: 2 / 24, nextDay: 4 / 24 },
    { fractionalDays: false, sameDay: 0, nextDay: 1 },
  ])(
    'measures elapsed days from the last review (fractionalDays: $fractionalDays)',
    ({ fractionalDays, sameDay, nextDay }) => {
      const elapsedDays: number[] = []
      const core = reviewedDefinition
        .use(elapsedDaysProbe(elapsedDays))
        .create({ config: { ...config, fractionalDays } })
      const first = new Date('2026-03-01T19:00:00.000Z')
      const second = new Date('2026-03-01T21:00:00.000Z')
      const third = new Date('2026-03-02T01:00:00.000Z')

      // A New card always starts at zero, whatever lastReviewAt it carries.
      let { card } = core.review({
        card: { ...core.newCard({ now: first }), lastReviewAt: START },
        grade: Rating.Good,
        now: first,
      })
      for (const now of [first, second, third]) {
        card = core.review({ card, grade: Rating.Good, now }).card
      }

      expect(elapsedDays).toEqual([0, 0, sameDay, nextDay])
    }
  )

  it('requires the last review time of a reviewed card', () => {
    const core = createReviewedCore()
    const { card } = core.review({
      card: core.newCard({ now: START }),
      grade: Rating.Good,
      now: START,
    })
    const input = { ...card, lastReviewAt: null }
    const message = 'Expected the last review time of a reviewed card'

    expectSchemaError(
      () => core.review({ card: input, grade: Rating.Good, now: at(1) }),
      message
    )
    expectSchemaError(() => core.preview({ card: input, now: at(1) }), message)
    expectSchemaError(
      () =>
        core.forward({
          history: [{ rating: Rating.Good, reviewTime: at(1) }],
          initialCard: input,
        }),
      message
    )
  })

  it('treats an undefined previous time as a missing last review', () => {
    // A plain JavaScript normalizer can return undefined instead of null, and a
    // time other than the review's.
    const core = defineScheduler({
      model: SM2Model,
      chrono: defineChrono({
        timeBasis: 'reviewed',
        schema: reviewedDateChrono.schema,
        defaultValue: reviewedDateChrono.defaultValue,
        create: reviewedDateChrono.create,
        normalize: () => ({
          value: { previous: undefined as never, current: at(-1) },
        }),
      }),
    }).create({ config: reviewedConfig })
    const first = core.review({
      card: core.newCard({ now: START }),
      grade: Rating.Good,
      now: START,
    })

    expect(first.card.lastReviewAt).toBe(START)
    expect(first.revlog.reviewTime).toBe(START)
    expectSchemaError(
      () => core.review({ card: first.card, grade: Rating.Good, now: at(1) }),
      'Expected the last review time of a reviewed card'
    )
  })

  it('forgets back to a card that was never reviewed', () => {
    const core = createReviewedCore()
    const { card } = core.forward({ history: HISTORY }).at(-1)!

    const forgotten = core.forget({ card, now: at(40) })

    expect(forgotten).toEqual(core.newCard({ now: at(40) }))
    expect(forgotten.lastReviewAt).toBeNull()
    const again = core.review({
      card: forgotten,
      grade: Rating.Good,
      now: at(41),
    })
    expect(again.revlog.lastReviewAt).toBeNull()
    expect(again.card.lastReviewAt).toEqual(at(41))
  })

  it('rejects middleware that needs a scheduled interval', () => {
    const intervalPolicy = defineMiddleware({
      name: 'test.interval-policy',
      handlers: {
        nextInterval(_ctx, next) {
          next()
        },
      },
    })
    const intervalReader = defineMiddleware({
      name: Symbol('test.interval-reader'),
      requiresInterval: true,
      handlers: {
        review(_ctx, next) {
          next()
        },
      },
    })
    const base = defineScheduler({
      model: SM2Model,
      chrono: reviewedDateChrono,
    })

    expectOperationError(
      () => base.use(intervalPolicy).create({ config: reviewedConfig }),
      'Middleware test.interval-policy needs a scheduled interval, which a chrono with a reviewed time basis does not solve'
    )
    expectOperationError(
      () =>
        base
          .use(schedulerStatsMiddleware, intervalReader)
          .create({ config: reviewedConfig }),
      'Middleware Symbol(test.interval-reader) needs a scheduled interval'
    )

    const bare = base.create({ config: reviewedConfig })
    expect(
      bare.review({
        card: bare.newCard({ now: START }),
        grade: Rating.Good,
        now: START,
      }).card.lastReviewAt
    ).toBe(START)

    const scheduled = dateDefinition
      .use(intervalPolicy, intervalReader)
      .create({ config })
    const card = scheduled.newCard({ now: START })
    expect(
      scheduled.review({ card, grade: Rating.Good, now: START }).card.dueAt
    ).toEqual(at(1))
  })

  it('rejects an interval written by a custom middleware', () => {
    const intervalWriter = defineMiddleware({
      name: Symbol('test.interval-writer'),
      handlers: {
        review(ctx, next) {
          next()
          ctx.scheduledDays = 0
        },
      },
    })
    const core = defineScheduler({
      model: SM2Model,
      chrono: reviewedDateChrono,
    })
      .use(intervalWriter)
      .create({ config: reviewedConfig })
    const card = core.newCard({ now: START })
    const message =
      'Unexpected scheduledDays: a chrono with a reviewed time basis schedules no interval'

    expectOperationError(
      () => core.review({ card, grade: Rating.Good, now: START }),
      message
    )
    expectOperationError(
      () => Array.from(core.preview({ card, now: START })),
      message
    )

    // Checked for a chrono that writes no review time on the card, too.
    const numericCore = defineScheduler({
      model: SM2Model,
      chrono: defineChrono({ ...numericChrono, timeBasis: 'reviewed' }),
    })
      .use(intervalWriter)
      .create({ config })
    const numericCard = numericCore.newCard({ now: 0 })
    expectOperationError(
      () =>
        numericCore.review({ card: numericCard, grade: Rating.Good, now: 0 }),
      message
    )
  })

  it('supports custom rating scales and preview subsets', () => {
    const core = defineScheduler({
      model: SM2SixGradeModel,
      chrono: reviewedDateChrono,
      preview: { grades: [3, 5] },
    })
      .use(schedulerStatsMiddleware)
      .create({
        config: {
          weights: SM2_SIX_GRADE_DEFAULT_WEIGHTS,
          fractionalDays: true,
        },
      })
    const solve = vi.spyOn(core.model, 'nextInterval')
    const first = core.review({
      card: core.newCard({ now: START }),
      grade: 4,
      now: START,
    })

    const previews = Array.from(core.preview({ card: first.card, now: at(1) }))
    expect(previews.map((item) => item.grade)).toEqual([3, 5])
    for (const { grade, card, revlog } of previews) {
      expect({ card, revlog }).toEqual(
        core.review({ card: first.card, grade, now: at(1) })
      )
    }

    const lapsed = core.review({ card: first.card, grade: 0, now: at(1) })
    expect(lapsed.revlog.rating).toBe(0)
    expect(lapsed.card).toMatchObject({
      state: State.Review,
      reps: 2,
      lapses: 1,
      lastReviewAt: at(1),
    })
    expect(core.rollback(lapsed)).toEqual(first.card)
    expect(solve).not.toHaveBeenCalled()
  })

  it('derives card and revlog fields from the chrono', () => {
    type ReviewedCore = ReturnType<typeof reviewedDefinition.create>
    type ReviewedResult = ReturnType<ReviewedCore['review']>
    type ReviewedCard = {
      interval: number
      easeFactor: number
      reviewStep: number
      state: State
      scheduleStatus: ScheduleStatus
      lastReviewAt: Date | null
      reps: number
      lapses: number
    }
    type ReviewedRevlog = {
      interval: number
      easeFactor: number
      reviewStep: number
      state: State
      scheduleStatus: ScheduleStatus
      rating: Grade
      lastReviewAt: Date | null
      reviewTime: Date
    }

    expectTypeOf<ReviewedResult['card']>().toEqualTypeOf<ReviewedCard>()
    expectTypeOf<ReviewedResult['revlog']>().toEqualTypeOf<ReviewedRevlog>()
    expectTypeOf<
      ReturnType<ReviewedCore['newCard']>
    >().toEqualTypeOf<ReviewedCard>()
    expectTypeOf<
      ReturnType<ReviewedCore['forget']>
    >().toEqualTypeOf<ReviewedCard>()
    expectTypeOf<
      ReturnType<ReviewedCore['rollback']>
    >().toEqualTypeOf<ReviewedCard>()
    expectTypeOf<
      ReturnType<ReviewedCore['forward']>[number]
    >().toEqualTypeOf<ReviewedResult>()
    expectTypeOf<
      SchedulerCardOf<typeof reviewedDefinition>
    >().toEqualTypeOf<ReviewedCard>()
    expectTypeOf<
      SchedulerRevlogOf<typeof reviewedDefinition>
    >().toEqualTypeOf<ReviewedRevlog>()
    expectTypeOf<ReviewedCard>().not.toHaveProperty('dueAt')
    expectTypeOf<ReviewedCard>().not.toHaveProperty('scheduledDays')
    expectTypeOf<ReviewedRevlog>().not.toHaveProperty('dueAt')
    expectTypeOf<ReviewedRevlog>().not.toHaveProperty('scheduledDays')
    expectTypeOf<
      SchedulerCardInputOf<typeof reviewedDefinition>['lastReviewAt']
    >().toEqualTypeOf<Date | null>()
    expectTypeOf<
      ReturnType<ReviewedCore['nextInterval']>
    >().toEqualTypeOf<number>()
    expectTypeOf<Parameters<ReviewedCore['review']>[0]['now']>().toEqualTypeOf<
      Date | undefined
    >()
  })
})

describe('scheduler with a scheduled time basis', () => {
  it('keeps the due time required for Date, Temporal and Numeric', () => {
    type DateResult = ReturnType<
      ReturnType<typeof dateDefinition.create>['review']
    >
    type TemporalResult = ReturnType<
      ReturnType<typeof temporalDefinition.create>['review']
    >
    type NumericResult = ReturnType<
      ReturnType<typeof numericDefinition.create>['review']
    >

    expectTypeOf<DateResult>().toEqualTypeOf<{
      card: {
        interval: number
        easeFactor: number
        reviewStep: number
        state: State
        scheduleStatus: ScheduleStatus
        dueAt: Date
        lastReviewAt: Date | null
      }
      revlog: {
        interval: number
        easeFactor: number
        reviewStep: number
        state: State
        scheduleStatus: ScheduleStatus
        rating: Grade
        dueAt: Date
        lastReviewAt: Date | null
        reviewTime: Date
      }
    }>()
    expectTypeOf<DateResult['card']['dueAt']>().toEqualTypeOf<Date>()
    expectTypeOf<DateResult['revlog']['dueAt']>().toEqualTypeOf<Date>()
    expectTypeOf<
      SchedulerCardInputOf<typeof dateDefinition>['dueAt']
    >().toEqualTypeOf<Date>()

    expectTypeOf<TemporalResult>().toEqualTypeOf<{
      card: {
        interval: number
        easeFactor: number
        reviewStep: number
        state: State
        scheduleStatus: ScheduleStatus
        dueAt: Temporal.Instant
        lastReviewAt: Temporal.Instant | null
      }
      revlog: {
        interval: number
        easeFactor: number
        reviewStep: number
        state: State
        scheduleStatus: ScheduleStatus
        rating: Grade
        dueAt: Temporal.Instant
        lastReviewAt: Temporal.Instant | null
        reviewTime: Temporal.Instant
      }
    }>()
    expectTypeOf<
      SchedulerCardInputOf<typeof temporalDefinition>['dueAt']
    >().toEqualTypeOf<Temporal.Instant>()

    expectTypeOf<NumericResult>().toEqualTypeOf<{
      card: {
        interval: number
        easeFactor: number
        reviewStep: number
        state: State
        scheduleStatus: ScheduleStatus
      }
      revlog: {
        interval: number
        easeFactor: number
        reviewStep: number
        state: State
        scheduleStatus: ScheduleStatus
        rating: Grade
      }
    }>()
  })

  it('solves the interval once without registered middleware', () => {
    const date = dateDefinition.create({ config })
    const temporal = temporalDefinition.create({
      config: { ...config, timezone: 'UTC', fractionalDays: false },
    })
    const numeric = numericDefinition.create({ config })
    const instant = Temporal.Instant.from(START.toISOString())

    for (const core of [date, temporal, numeric]) {
      expect(core.definition.chrono.timeBasis).toBeUndefined()
    }

    const dateSolve = vi.spyOn(date.model, 'nextInterval')
    const dateStep = vi.spyOn(date.model, 'step')
    const dateAdd = vi.spyOn(date.chrono, 'add')
    const dateResult = date.review({
      card: date.newCard({ now: START }),
      grade: Rating.Good,
      now: START,
    })
    // SM-2 schedules a first Good review one day ahead.
    expect(dateResult.card).toMatchObject({ dueAt: at(1), lastReviewAt: START })
    expect(dateResult.revlog).toMatchObject({
      dueAt: START,
      lastReviewAt: null,
      reviewTime: START,
    })
    expect(dateSolve).toHaveBeenCalledTimes(1)
    expect(dateStep).toHaveBeenCalledTimes(1)
    expect(dateAdd).toHaveBeenCalledTimes(1)

    const temporalResult = temporal.review({
      card: temporal.newCard({ now: instant }),
      grade: Rating.Good,
      now: instant,
    })
    expect(temporalResult.card.dueAt.epochMilliseconds).toBe(at(1).getTime())
    expect(temporalResult.card.lastReviewAt).toBe(instant)

    const numericSolve = vi.spyOn(numeric.model, 'nextInterval')
    const numericAdd = vi.spyOn(numeric.chrono, 'add')
    const numericResult = numeric.review({
      card: numeric.newCard({ now: 0 }),
      grade: Rating.Good,
      now: 0,
    })
    expect(numericResult.card).toEqual({
      interval: 1,
      easeFactor: 2.5,
      reviewStep: 1,
      state: State.Review,
      scheduleStatus: 'review',
    })
    expect(numericSolve).toHaveBeenCalledTimes(1)
    // Without a card default there is no due time to compute.
    expect(numericAdd).not.toHaveBeenCalled()
  })

  it('reviews with a chrono that has no card default and cannot add days', () => {
    const { now, difference } = numericChrono.create()
    const core = defineScheduler({
      model: SM2Model,
      chrono: defineChrono({
        schema: { time: numericChrono.schema.time },
        normalize: numericChrono.normalize,
        create() {
          return {
            now,
            difference,
            add() {
              throw new Error('add is not supported')
            },
          }
        },
      }),
    }).create({ config })
    const card = core.newCard({ now: 0 })

    const result = core.review({ card, grade: Rating.Good, now: 0 })

    expect(result.card).toEqual({
      interval: 1,
      easeFactor: 2.5,
      reviewStep: 1,
      state: State.Review,
      scheduleStatus: 'review',
    })
    expect(Array.from(core.preview({ card, now: 0 }))).toHaveLength(4)
    expect(
      core.forward({ history: [{ rating: Rating.Good, reviewTime: 0 }] })
    ).toEqual([result])
  })

  it('steps the model once for each candidate grade', () => {
    const core = dateDefinition.create({ config })
    const card = core.newCard({ now: START })
    const step = vi.spyOn(core.model, 'step')
    const solve = vi.spyOn(core.model, 'nextInterval')

    const previews = Array.from(core.preview({ card, now: START }))

    expect(previews).toHaveLength(4)
    expect(step.mock.calls.map(([input]) => input.rating)).toEqual([
      Rating.Again,
      Rating.Hard,
      Rating.Good,
      Rating.Easy,
    ])
    expect(solve).toHaveBeenCalledTimes(4)
  })

  it.each([0, 1 / 1440, 2.5])(
    'keeps an interval of %s days set by an outer middleware',
    (days) => {
      const seen: (number | undefined)[] = []
      const core = dateDefinition
        .use(
          defineMiddleware({
            name: Symbol('test.fixed-interval'),
            handlers: {
              review(ctx, next) {
                ctx.scheduledDays = days
                next()
              },
            },
          }),
          defineMiddleware({
            name: Symbol('test.interval-observer'),
            handlers: {
              review(ctx, next) {
                next()
                seen.push(ctx.scheduledDays)
              },
            },
          })
        )
        .create({ config: { ...config, fractionalDays: true } })
      const solve = vi.spyOn(core.model, 'nextInterval')

      const { card } = core.review({
        card: core.newCard({ now: START }),
        grade: Rating.Good,
        now: START,
      })

      expect(card.dueAt).toEqual(at(days))
      expect(seen).toEqual([days])
      expect(solve).not.toHaveBeenCalled()
    }
  )

  it('solves the interval innermost, after every registered middleware', () => {
    const order: string[] = []
    const trace = (name: string) =>
      defineMiddleware({
        name,
        handlers: {
          nextInterval(ctx, next) {
            order.push(`${name}.interval:${ctx.scheduledDays}`)
            next()
            order.push(`${name}.interval.unwind:${ctx.scheduledDays}`)
          },
          review(ctx, next) {
            order.push(`${name}.review:${ctx.scheduledDays}`)
            next()
            order.push(`${name}.review.unwind:${ctx.scheduledDays}`)
          },
        },
      })
    const core = dateDefinition
      .use(trace('outer'), trace('inner'))
      .create({ config })

    core.review({
      card: core.newCard({ now: START }),
      grade: Rating.Good,
      now: START,
    })

    expect(order).toEqual([
      'outer.review:undefined',
      'outer.interval:undefined',
      'inner.review:undefined',
      'inner.interval:undefined',
      'inner.interval.unwind:1',
      'inner.review.unwind:1',
      'outer.interval.unwind:1',
      'outer.review.unwind:1',
    ])
  })

  it('adds the interval solver once and leaves the definition unchanged', () => {
    const solver = vi.spyOn(schedulerIntervalMiddleware.handlers!, 'review')
    const registered = vi.fn()
    const probe = (name: string) =>
      defineMiddleware({
        name,
        handlers: {
          review(_ctx, next) {
            registered(name)
            next()
          },
        },
      })
    const definition = dateDefinition.use(probe('first'))

    // Reading the definition or creating from it must not append again.
    const schema = definition.schema
    const defaultValue = definition.defaultValue
    const cores = [
      definition.create({ config }),
      definition.create({ config }),
      definition.use(probe('second')).create({ config }),
      definition.create({ config }),
      dateDefinition.create({ config }),
    ]
    expect(definition.schema).toBe(schema)
    expect(definition.defaultValue).toBe(defaultValue)

    const calls = cores.map((core) => {
      solver.mockClear()
      registered.mockClear()
      core.review({
        card: core.newCard({ now: START }),
        grade: Rating.Good,
        now: START,
      })
      return {
        solver: solver.mock.calls.length,
        registered: registered.mock.calls.map(([name]) => name),
      }
    })
    solver.mockRestore()

    expect(calls).toEqual([
      { solver: 1, registered: ['first'] },
      { solver: 1, registered: ['first'] },
      { solver: 1, registered: ['first', 'second'] },
      { solver: 1, registered: ['first'] },
      { solver: 1, registered: [] },
    ])
  })
})
