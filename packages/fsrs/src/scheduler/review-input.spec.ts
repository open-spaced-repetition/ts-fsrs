import {
  type AnyModel,
  type AnyModelCore,
  type AnySchedulerCore,
  defineSchema,
  isFiniteNumber,
  isObject,
  type ModelReviewInput,
  type ModelStepInput,
  type RatingScale,
  type RatingScaleGradeOf,
  type SchedulerDefinition,
  SRSSchemaError,
} from '@open-spaced-repetition/srs-kit'
import {
  dateChrono,
  defineChrono,
  defineMiddleware,
  defineModel,
  defineScheduler,
  Rating,
  State,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
} from 'ts-fsrs'
import { FSRS6_DEFAULT_WEIGHTS, FSRS6Model } from 'ts-fsrs/models/fsrs-6'
import { Reschedule } from 'ts-fsrs/reschedule'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'

const sixGradeScale = Object.freeze({
  Manual: Object.freeze({ value: -1, manual: true }),
  Blackout: Object.freeze({ value: 0, lapse: true }),
  Wrong: Object.freeze({ value: 1, lapse: true }),
  HardFail: Object.freeze({ value: 2, lapse: true }),
  PassHard: Object.freeze({ value: 3 }),
  PassGood: Object.freeze({ value: 4 }),
  PassEasy: Object.freeze({ value: 5 }),
} as const) satisfies RatingScale

type SixGrade = RatingScaleGradeOf<typeof sixGradeScale>

/** Prior reviews of the same user, supplied by the application. */
type ReviewHistory = readonly {
  readonly rating: number
  readonly elapsedDays: number
}[]

type HistoryInput = { readonly history: ReviewHistory }

const historySchema = defineSchema<HistoryInput>((value) => {
  const history = isObject(value) ? value.history : undefined
  if (
    !Array.isArray(history) ||
    !history.every(
      (entry) =>
        isObject(entry) &&
        isFiniteNumber(entry.rating) &&
        isFiniteNumber(entry.elapsedDays)
    )
  ) {
    return { issues: [{ message: 'Expected review history' }] }
  }
  return { value: { history } }
})

type StabilityState = { readonly stability: number }

const stabilitySchema = defineSchema<StabilityState>((value) =>
  isObject(value) && isFiniteNumber(value.stability)
    ? { value: { stability: value.stability } }
    : { issues: [{ message: 'Expected stability' }] }
)

const emptyConfigSchema = defineSchema<object>(() => ({ value: {} }))

type HistoryStepInput = ModelStepInput<StabilityState, SixGrade> &
  ModelReviewInput<HistoryInput>

/** Each prior pass (rating 3 or more) in the history adds a day of stability. */
const passesIn = (history: ReviewHistory) =>
  history.filter((entry) => entry.rating >= 3).length

function createHistoryModel(onStep?: (input: HistoryStepInput) => void) {
  return defineModel({
    name: 'six-grade-history',
    ratings: sixGradeScale,
    schema: {
      config: emptyConfigSchema,
      memoryState: stabilitySchema,
      reviewInput: historySchema,
    },
    defaultValue: { memoryState: () => ({ stability: 1 }) },
    create({ config }) {
      const step = (input: HistoryStepInput): StabilityState => {
        onStep?.(input)
        return {
          stability:
            Math.max(1, input.rating) + passesIn(input.reviewInput.history),
        }
      }
      return {
        config,
        bounds: { sMin: 0.01, sMax: 36500 },
        algorithm: null,
        step,
        nextInterval: (state, desiredRetention) =>
          Math.max(0.01, (state.stability * 0.9) / desiredRetention),
        forgettingCurve: () => 0.9,
        forward({ history, initialState }) {
          const states: StabilityState[] = []
          let memoryState = initialState ?? null
          for (const review of history) {
            memoryState = step({
              memoryState,
              rating: review.rating,
              elapsedDays: review.deltaT,
              reviewInput: review.reviewInput,
            })
            states.push(memoryState)
          }
          return states
        },
      }
    },
  })
}

type Seen = { readonly handler: string; readonly history: ReviewHistory }

/** Reads the same `history` as the model and records what it saw. */
function createHistoryMiddleware(seen: Seen[]) {
  return defineMiddleware({
    name: Symbol('history'),
    schema: { reviewInput: historySchema },
    handlers: {
      nextInterval(ctx, next) {
        expectTypeOf(ctx.input.history).toEqualTypeOf<ReviewHistory>()
        seen.push({ handler: 'nextInterval', history: ctx.input.history })
        next()
      },
      review(ctx, next) {
        seen.push({ handler: 'review', history: ctx.input.history })
        next()
      },
    },
  })
}

const fsrs6Config = {
  weights: FSRS6_DEFAULT_WEIGHTS,
  enableShortTerm: true,
  numRelearningSteps: 1,
}

const now = new Date('2026-01-01T00:00:00Z')
const DAY = 86_400_000
const dayAfter = (days: number) => new Date(now.getTime() + days * DAY)

const history: ReviewHistory = [
  { rating: 4, elapsedDays: 2 },
  { rating: 1, elapsedDays: 1 },
  { rating: 5, elapsedDays: 4 },
]

function createSixGradeCore() {
  const steps: HistoryStepInput[] = []
  const seen: Seen[] = []
  const core = defineScheduler({
    model: createHistoryModel((input) => steps.push(input)),
    chrono: dateChrono,
  })
    .use(
      schedulerLearningStepsMiddleware,
      schedulerMaximumIntervalMiddleware,
      schedulerMonotonicIntervalMiddleware,
      createHistoryMiddleware(seen)
    )
    .create({
      config: {
        enableShortTerm: true,
        learningSteps: ['1m', '10m'],
        relearningSteps: ['10m'],
        maximumInterval: 36500,
      },
    })
  return { core, steps, seen }
}

const requiredHintSchema = defineSchema<{ readonly hint: number }>((value) =>
  isObject(value) && isFiniteNumber(value.hint)
    ? { value: { hint: value.hint } }
    : { issues: [{ message: 'Expected hint' }] }
)

/** Requires a `hint` that only this middleware reads. */
const requiredHintMiddleware = defineMiddleware({
  name: Symbol('required-hint'),
  schema: { reviewInput: requiredHintSchema },
})

/** Graduates a new card to Review with PassEasy. */
function reviewCard(core: ReturnType<typeof createSixGradeCore>['core']) {
  return core.review({
    card: core.newCard({ now }),
    grade: 5,
    now,
    history: [],
  })
}

describe('review input with a six-grade model and ts-fsrs middleware', () => {
  it('shares one history between model.step, monotonic intervals and middleware', () => {
    const { core, steps, seen } = createSixGradeCore()
    const { card } = reviewCard(core)
    expect(card.state).toBe(State.Review)
    steps.length = 0
    seen.length = 0

    const result = core.review({ card, grade: 5, now: dayAfter(4), history })

    // Monotonic intervals step every lower grade with the same history.
    expect(steps.map((step) => step.rating)).toEqual([5, 0, 1, 2, 3, 4])
    expect(steps.every((step) => step.reviewInput.history === history)).toBe(
      true
    )
    expect(new Set(steps.map((step) => step.reviewInput)).size).toBe(1)
    expect(seen).toEqual([
      { handler: 'review', history },
      { handler: 'nextInterval', history },
    ])
    expect(result.card.stability).toBe(5 + passesIn(history))
    expect(result.card).not.toHaveProperty('history')
    expect(result.revlog).not.toHaveProperty('history')
    // Rollback reads the revlog only.
    expect(core.rollback(result)).toEqual(card)
  })

  it('parses once per preview for model and middleware', () => {
    const { core, steps } = createSixGradeCore()
    const { card } = reviewCard(core)
    steps.length = 0
    const validate = vi.spyOn(historySchema['~standard'], 'validate')
    try {
      const items = Array.from(
        core.preview({ card, now: dayAfter(4), history })
      )
      expect(items.map((item) => item.grade)).toEqual([0, 1, 2, 3, 4, 5])
      expect(validate).toHaveBeenCalledTimes(1)
    } finally {
      validate.mockRestore()
    }
    expect(new Set(steps.map((step) => step.reviewInput)).size).toBe(1)
    expect(Object.isFrozen(steps[0].reviewInput)).toBe(true)
  })

  it('steps lower grades of a standalone interval query with its history', () => {
    const { core, steps, seen } = createSixGradeCore()
    const { card } = reviewCard(core)
    const { card: next } = core.review({
      card,
      grade: 5,
      now: dayAfter(4),
      history,
    })
    steps.length = 0

    const days = core.nextInterval(next, 0.9, {
      card,
      grade: 5,
      elapsedDays: 4,
      history,
    })

    expect(days).toBe((next.dueAt.getTime() - dayAfter(4).getTime()) / DAY)
    expect(steps.map((step) => step.rating)).toEqual([0, 1, 2, 3, 4])
    expect(steps.every((step) => step.reviewInput.history === history)).toBe(
      true
    )
    expect(seen.at(-1)).toEqual({ handler: 'nextInterval', history })
    expect(() =>
      // @ts-expect-error history is required
      core.nextInterval(next, 0.9, { card, grade: 5, elapsedDays: 4 })
    ).toThrow(SRSSchemaError)
  })
})

describe('Reschedule review input', () => {
  const reviews = [
    { rating: 5, reviewTime: dayAfter(4), history },
    { rating: -1, reviewTime: dayAfter(2), history: [] },
    { rating: 4, reviewTime: dayAfter(0), history: [] },
    { rating: 3, reviewTime: dayAfter(9), history: history.slice(0, 1) },
  ] as const

  it('passes each review its own history through reschedule and replay', () => {
    const { core } = createSixGradeCore()
    const reschedule = new Reschedule(core)
    expectTypeOf<
      Parameters<typeof reschedule.reschedule>[0]['history'][number]['history']
    >().toEqualTypeOf<ReviewHistory>()

    const { results } = reschedule.reschedule({ history: reviews })
    // Sorted by review time, manual ratings skipped; stability depends on
    // each review's own history.
    expect(results).toEqual(
      core.forward({ history: [reviews[2], reviews[0], reviews[3]] })
    )
    expect(results.map((result) => result.revlog.rating)).toEqual([4, 5, 3])
    expect(results.map((result) => result.card.stability)).toEqual([
      4,
      5 + passesIn(history),
      3 + passesIn(history.slice(0, 1)),
    ])

    const { memoryStates } = reschedule.replay({ history: reviews })
    expect(memoryStates).toEqual([
      { stability: 4 },
      { stability: 5 + passesIn(history) },
      { stability: 3 + passesIn(history.slice(0, 1)) },
    ])
  })

  it('validates the history of every non-manual review', () => {
    const { core } = createSixGradeCore()
    const reschedule = new Reschedule(core)
    const invalid = [
      { rating: 4, reviewTime: dayAfter(0), history: [{ rating: 'x' }] },
    ] as never

    expect(() => reschedule.reschedule({ history: invalid })).toThrow(
      'Expected review history'
    )
    expect(() => reschedule.replay({ history: invalid })).toThrow(
      'Expected review history'
    )
    expect(() =>
      reschedule.replay({
        // @ts-expect-error history is required
        history: [{ rating: 4, reviewTime: dayAfter(0) }],
      })
    ).toThrow('Expected review history')
    // Manual reviews are skipped before their review input is read.
    expect(
      reschedule.replay({
        history: [
          { rating: -1, reviewTime: dayAfter(0), history: 'x' as never },
          { rating: 4, reviewTime: dayAfter(1), history: [] },
        ],
      }).memoryStates
    ).toEqual([{ stability: 4 }])
  })

  it('keeps review items unchanged for schedulers without review input', () => {
    const scheduler = defineScheduler({
      model: FSRS6Model,
      chrono: dateChrono,
    }).create({ config: fsrs6Config })
    const reschedule = new Reschedule(scheduler)
    expectTypeOf<
      keyof Parameters<typeof reschedule.reschedule>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime'>()
    expectTypeOf<
      keyof Parameters<typeof reschedule.replay>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime'>()

    const plainHistory = [
      { rating: Rating.Good, reviewTime: dayAfter(0) },
      { rating: Rating.Again, reviewTime: dayAfter(3) },
    ]
    expect(reschedule.reschedule({ history: plainHistory }).results).toEqual(
      scheduler.forward({ history: plainHistory })
    )
  })

  it('passes middleware-only review input to reschedule and ignores it in replay', () => {
    const hints: (number | undefined)[] = []
    const hintSchema = defineSchema<{ readonly hint?: number }>((value) => {
      const hint = isObject(value) ? value.hint : undefined
      return hint === undefined || isFiniteNumber(hint)
        ? { value: hint === undefined ? {} : { hint } }
        : { issues: [{ message: 'Expected finite hint' }] }
    })
    const scheduler = defineScheduler({ model: FSRS6Model, chrono: dateChrono })
      .use(
        defineMiddleware({
          name: Symbol('hint'),
          schema: { reviewInput: hintSchema },
          handlers: {
            review(ctx, next) {
              hints.push(ctx.input.hint)
              next()
            },
          },
        })
      )
      .create({ config: fsrs6Config })
    const plain = new Reschedule(
      defineScheduler({ model: FSRS6Model, chrono: dateChrono }).create({
        config: fsrs6Config,
      })
    )
    const reschedule = new Reschedule(scheduler)
    const hinted = [
      { rating: Rating.Good, reviewTime: dayAfter(3), hint: 3 },
      { rating: Rating.Good, reviewTime: dayAfter(0), hint: 1 },
      { rating: Rating.Hard, reviewTime: dayAfter(5) },
    ]

    const { results } = reschedule.reschedule({ history: hinted })
    expect(hints).toEqual([1, 3, undefined])
    expect(results).toEqual(plain.reschedule({ history: hinted }).results)
    expect(results.every((result) => !('hint' in result.card))).toBe(true)
    expect(reschedule.replay({ history: hinted })).toEqual(
      plain.replay({ history: hinted })
    )
  })

  it('keeps review input fields when review times are normalized', () => {
    const hints: (number | undefined)[] = []
    const doublingChrono = defineChrono({
      schema: {
        time: defineSchema<number, number>((value) =>
          typeof value === 'number'
            ? { value: value * 2 }
            : { issues: [{ message: 'Expected numeric review time' }] }
        ),
      },
      normalize(value) {
        return { value: { previous: value.time, current: value.time } }
      },
      create() {
        return {
          now: () => 0,
          compare: (left, right) => left - right,
          difference: (from, to) => to - from,
          add: (from, days) => from + days,
        }
      },
    })
    const reschedule = new Reschedule(
      defineScheduler({ model: FSRS6Model, chrono: doublingChrono })
        .use(
          defineMiddleware({
            name: Symbol('hint'),
            schema: {
              reviewInput: defineSchema<{ readonly hint?: number }>(
                (value) => ({
                  value:
                    isObject(value) && isFiniteNumber(value.hint)
                      ? { hint: value.hint }
                      : {},
                })
              ),
            },
            handlers: {
              review(ctx, next) {
                hints.push(ctx.input.hint)
                next()
              },
            },
          })
        )
        .create({ config: fsrs6Config })
    )
    const history = [
      { rating: Rating.Good, reviewTime: 3, hint: 3 },
      { rating: Rating.Good, reviewTime: 1, hint: 1 },
    ]

    const { results } = reschedule.reschedule({ history })

    expect(hints).toEqual([1, 3])
    expect(results.map((result) => result.revlog.rating)).toEqual([
      Rating.Good,
      Rating.Good,
    ])
    expect(history[0]).toEqual({ rating: Rating.Good, reviewTime: 3, hint: 3 })
  })

  it('types replay history from the model schema, without middleware fields', () => {
    const plain = new Reschedule(
      defineScheduler({ model: FSRS6Model, chrono: dateChrono }).create({
        config: fsrs6Config,
      })
    )
    const reschedule = new Reschedule(
      defineScheduler({ model: FSRS6Model, chrono: dateChrono })
        .use(requiredHintMiddleware)
        .create({ config: fsrs6Config })
    )
    expectTypeOf<
      keyof Parameters<typeof reschedule.replay>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime'>()
    expectTypeOf<
      Parameters<typeof reschedule.reschedule>[0]['history'][number]['hint']
    >().toEqualTypeOf<number>()
    const reviews = [
      { rating: Rating.Good, reviewTime: dayAfter(0) },
      { rating: Rating.Again, reviewTime: dayAfter(3) },
    ]

    expect(reschedule.replay({ history: reviews })).toEqual(
      plain.replay({ history: reviews })
    )
    expect(() =>
      // @ts-expect-error reschedule runs the middleware, which requires hint
      reschedule.reschedule({ history: reviews })
    ).toThrow('Expected hint')
    expect(
      reschedule.reschedule({
        history: reviews.map(({ rating, reviewTime }) => ({
          rating,
          reviewTime,
          hint: 1,
        })),
      }).results
    ).toEqual(plain.reschedule({ history: reviews }).results)

    const historyReschedule = new Reschedule(
      defineScheduler({ model: createHistoryModel(), chrono: dateChrono })
        .use(requiredHintMiddleware)
        .create({ config: {} })
    )
    expectTypeOf<
      keyof Parameters<typeof historyReschedule.replay>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime' | 'history'>()
    expectTypeOf<
      keyof Parameters<
        typeof historyReschedule.reschedule
      >[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime' | 'history' | 'hint'>()
    expect(
      historyReschedule.replay({
        history: [{ rating: 4, reviewTime: dayAfter(0), history }],
      }).memoryStates
    ).toEqual([{ stability: 4 + passesIn(history) }])
    expect(() =>
      historyReschedule.replay({
        // @ts-expect-error the model requires history
        history: [{ rating: 4, reviewTime: dayAfter(0) }],
      })
    ).toThrow('Expected review history')
  })

  it('accepts cores with required review input as AnySchedulerCore', () => {
    // ts-fsrs bundles its own copy of the srs-kit declarations, so a core built
    // with the other copy is compared with `AnySchedulerCore` member by member,
    // and strict function types check each parameter.
    type Structural<T> = { readonly [Key in keyof T]: T[Key] }
    const middlewareOnly = defineScheduler({
      model: FSRS6Model,
      chrono: dateChrono,
    })
      .use(requiredHintMiddleware)
      .create({ config: fsrs6Config })
    const { core: modelInput } = createSixGradeCore()

    expectTypeOf(middlewareOnly).toExtend<Structural<AnySchedulerCore>>()
    expectTypeOf(modelInput).toExtend<Structural<AnySchedulerCore>>()
    expectTypeOf(modelInput.model).toExtend<Structural<AnyModelCore>>()
    expectTypeOf<
      ReturnType<typeof modelInput.definition.model.create>
    >().toExtend<Structural<ReturnType<AnyModel['create']>>>()
    // The definition keeps the model schema that replay reads.
    expectTypeOf(modelInput.definition.model.schema.reviewInput).toEqualTypeOf<
      typeof historySchema | undefined
    >()
    expectTypeOf(middlewareOnly.definition).toEqualTypeOf<SchedulerDefinition>()
    expect(new Reschedule(middlewareOnly).scheduler).toBe(middlewareOnly)
    expect(new Reschedule(modelInput).scheduler).toBe(modelInput)
  })
})
