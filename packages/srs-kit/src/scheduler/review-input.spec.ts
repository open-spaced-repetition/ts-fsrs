import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { dateChrono } from '@/chrono/presets/date/chrono.js'
import {
  defineMiddleware,
  type ReviewCandidateContext,
} from '@/middleware/index.js'
import { defineModel, type ModelStepInput } from '@/model/index.js'
import {
  SM2_DEFAULT_WEIGHTS,
  SM2Model,
  type SM2State,
} from '@/model/sm2.test.js'
import {
  SM2_SIX_GRADE_DEFAULT_WEIGHTS,
  type SM2SixGrade,
  SM2SixGradeModel,
} from '@/model/sm2-six-grade.test.js'
import {
  createSM2SixGradeHistoryModel,
  HISTORY_LAPSE_PENALTY,
  type HistoryReviewInput,
  historyReviewInputSchema,
  type ReviewHistory,
  SM2SixGradeHistoryModel,
  type SM2SixGradeHistoryStepInput,
} from '@/model/sm2-six-grade-history.test.js'
import { Rating } from '@/primitives/rating.js'
import {
  defineSchema,
  isFiniteNumber,
  isObject,
  type SchemaInput,
  type SchemaOutput,
  SRSSchemaError,
} from '@/schema/index.js'
import { defineScheduler } from './define-scheduler.js'
import type { SchedulerEnvFor, SchedulerReviewInputOf } from './infer.js'

const now = new Date('2026-01-01T00:00:00Z')
const DAY = 86_400_000
const dayAfter = (days: number) => new Date(now.getTime() + days * DAY)
const daysAfter = (date: Date) => (date.getTime() - now.getTime()) / DAY

const sixGradeConfig = { weights: SM2_SIX_GRADE_DEFAULT_WEIGHTS }
const sm2Config = { weights: SM2_DEFAULT_WEIGHTS }

/** One lapse (rating below 3) and one pass. */
const history: ReviewHistory = [
  { rating: 1, elapsedDays: 3 },
  { rating: 4, elapsedDays: 1 },
]

type Seen = { readonly handler: string; readonly history: ReviewHistory }

/** Reads `history` too, and stretches each interval by one day per entry. */
function createHistoryMiddleware(seen: Seen[] = []) {
  return defineMiddleware({
    name: Symbol('history'),
    schema: { reviewInput: historyReviewInputSchema },
    handlers: {
      nextInterval(ctx, next) {
        expectTypeOf(ctx.input.history).toEqualTypeOf<ReviewHistory>()
        seen.push({ handler: 'nextInterval', history: ctx.input.history })
        next()
        ctx.scheduledDays = ctx.scheduledDays! + ctx.input.history.length
      },
      review(ctx, next) {
        expectTypeOf(ctx.input.history).toEqualTypeOf<ReviewHistory>()
        seen.push({ handler: 'review', history: ctx.input.history })
        next()
      },
    },
  })
}

/** Steps every other grade of the review, as monotonic intervals do. */
const stepAllGradesMiddleware = defineMiddleware({
  name: Symbol('step-all-grades'),
  handlers: {
    nextInterval(ctx, next) {
      next()
      const candidate = ctx.candidate as ReviewCandidateContext<number>
      for (const grade of ctx.instance.ratings.grades) candidate.step(grade)
    },
  },
})

function createHistoryCore() {
  const steps: SM2SixGradeHistoryStepInput[] = []
  const seen: Seen[] = []
  const core = defineScheduler({
    model: createSM2SixGradeHistoryModel((input) => steps.push(input)),
    chrono: dateChrono,
  })
    .use(createHistoryMiddleware(seen))
    .create({ config: sixGradeConfig })
  return { core, steps, seen }
}

const plainSixGradeCore = defineScheduler({
  model: SM2SixGradeModel,
  chrono: dateChrono,
}).create({ config: sixGradeConfig })

type HintInput = { readonly hint?: number }

const hintSchema = defineSchema<HintInput>((value) => {
  const hint = isObject(value) ? value.hint : undefined
  if (hint === undefined) return { value: {} }
  return isFiniteNumber(hint)
    ? { value: { hint } }
    : { issues: [{ message: 'Expected finite hint' }] }
})

/** Returns the number of entries under the same `history` key. */
const historyCountSchema = defineSchema<
  HistoryReviewInput,
  { readonly history: number }
>((value) => {
  const history = isObject(value) ? value.history : undefined
  return Array.isArray(history)
    ? { value: { history: history.length } }
    : { issues: [{ message: 'Expected review history' }] }
})

type Read = readonly [handler: string, value: unknown]

/**
 * Reads `history` as the list its schema returns, and stretches each interval
 * by one day per entry.
 */
function createListMiddleware(name: string, reads: Read[]) {
  return defineMiddleware({
    name: Symbol(name),
    schema: { reviewInput: historyReviewInputSchema },
    handlers: {
      review(ctx, next) {
        expectTypeOf(ctx.input.history).toEqualTypeOf<ReviewHistory>()
        reads.push([name, ctx.input.history.map((entry) => entry.rating)])
        next()
      },
      nextInterval(ctx, next) {
        expectTypeOf(ctx.input.history).toEqualTypeOf<ReviewHistory>()
        reads.push([`${name}:interval`, ctx.input.history.length])
        next()
        ctx.scheduledDays = ctx.scheduledDays! + ctx.input.history.length
      },
    },
  })
}

/** Reads `history` as the count its schema returns. */
function createCountMiddleware(name: string, reads: Read[]) {
  return defineMiddleware({
    name: Symbol(name),
    schema: { reviewInput: historyCountSchema },
    handlers: {
      review(ctx, next) {
        expectTypeOf(ctx.input.history).toEqualTypeOf<number>()
        reads.push([name, ctx.input.history])
        next()
      },
      nextInterval(ctx, next) {
        expectTypeOf(ctx.input.history).toEqualTypeOf<number>()
        reads.push([`${name}:interval`, ctx.input.history])
        next()
      },
    },
  })
}

type OptionalCount = { readonly history?: number }

/** Declares `history` as an optional count and leaves it out. */
const omittedCountSchema = defineSchema<HistoryReviewInput, OptionalCount>(
  () => ({ value: {} })
)

/** Declares `history` as an optional count and returns it as `undefined`. */
const undefinedCountSchema = defineSchema<HistoryReviewInput, OptionalCount>(
  () => ({ value: { history: undefined } })
)

/** Formats an optional count, telling a left-out key from an `undefined` one. */
const readOptionalCount = (input: OptionalCount) =>
  'history' in input ? input.history?.toFixed(0) : 'absent'

/** Reads `history` as the optional count its schema declares. */
function createOptionalCountMiddleware(
  name: string,
  schema: typeof omittedCountSchema,
  reads: Read[] = []
) {
  return defineMiddleware({
    name: Symbol(name),
    schema: { reviewInput: schema },
    handlers: {
      review(ctx, next) {
        expectTypeOf(ctx.input.history).toEqualTypeOf<number | undefined>()
        reads.push([name, readOptionalCount(ctx.input)])
        next()
      },
      nextInterval(ctx, next) {
        expectTypeOf(ctx.input.history).toEqualTypeOf<number | undefined>()
        reads.push([`${name}:interval`, readOptionalCount(ctx.input)])
        next()
      },
    },
  })
}

describe('review input of a six-grade model and middleware sharing history', () => {
  it('passes the same history to model.step and handlers without storing it', () => {
    const { core, steps, seen } = createHistoryCore()
    expectTypeOf<
      Parameters<typeof core.review>[0]['history']
    >().toEqualTypeOf<ReviewHistory>()
    expectTypeOf<
      Parameters<typeof core.review>[0]['grade']
    >().toEqualTypeOf<SM2SixGrade>()
    const card = core.newCard({ now })
    const result = core.review({ card, grade: 4, now, history })
    const plain = plainSixGradeCore.review({ card, grade: 4, now })

    expect(steps).toHaveLength(1)
    expect(steps[0].reviewInput).toEqual({ history })
    expect(steps[0].reviewInput.history).toBe(history)
    expect(seen).toEqual([
      { handler: 'review', history },
      { handler: 'nextInterval', history },
    ])
    expect(seen[1].history).toBe(history)
    // The model lowers the ease factor for the lapse in the history, and the
    // middleware adds one day per history entry.
    expect(result.card.easeFactor).toBeCloseTo(
      plain.card.easeFactor - HISTORY_LAPSE_PENALTY
    )
    expect(daysAfter(result.card.dueAt)).toBe(
      daysAfter(plain.card.dueAt) + history.length
    )
    expect(result.card).not.toHaveProperty('history')
    expect(result.revlog).not.toHaveProperty('history')
    expect(core.rollback(result)).toEqual(card)
  })

  it('parses once per preview and shares the fields with every grade', () => {
    const { core, steps, seen } = createHistoryCore()
    const card = core.newCard({ now })
    const validate = vi.spyOn(historyReviewInputSchema['~standard'], 'validate')
    try {
      const preview = core.preview({ card, now, history })
      // Model and middleware share one schema, so it runs once.
      expect(validate).toHaveBeenCalledTimes(1)
      const items = Array.from(preview)
      expect(validate).toHaveBeenCalledTimes(1)

      expect(items.map((item) => item.grade)).toEqual([0, 1, 2, 3, 4, 5])
      expect(steps.map((step) => step.rating)).toEqual([0, 1, 2, 3, 4, 5])
      expect(new Set(steps.map((step) => step.reviewInput)).size).toBe(1)
      expect(Object.isFrozen(steps[0].reviewInput)).toBe(true)
      expect(seen.every((entry) => entry.history === history)).toBe(true)
      expect(items.every((item) => !('history' in item.card))).toBe(true)
    } finally {
      validate.mockRestore()
    }
  })

  it('applies the history to a preview grade subset', () => {
    const steps: SM2SixGradeHistoryStepInput[] = []
    const core = defineScheduler({
      model: createSM2SixGradeHistoryModel((input) => steps.push(input)),
      chrono: dateChrono,
      preview: { grades: [5, 0] },
    })
      .use(createHistoryMiddleware())
      .create({ config: sixGradeConfig })
    const card = core.newCard({ now })
    const items = Array.from(core.preview({ card, now, history }))

    expectTypeOf(items[0].grade).toEqualTypeOf<0 | 5>()
    expect(items.map((item) => item.grade)).toEqual([0, 5])
    expect(steps.map((step) => step.reviewInput.history)).toEqual([
      history,
      history,
    ])
    const reviewed = core.review({ card, grade: 5, now, history })
    expect(items[1]).toEqual({
      grade: 5,
      card: reviewed.card,
      revlog: reviewed.revlog,
    })
  })

  it('passes each forward item its own history', () => {
    const { core, steps } = createHistoryCore()
    const histories: ReviewHistory[] = [
      [],
      [{ rating: 4, elapsedDays: 1 }],
      [
        { rating: 0, elapsedDays: 2 },
        { rating: 2, elapsedDays: 1 },
      ],
    ]
    const results = core.forward({
      history: [
        { rating: 4, reviewTime: dayAfter(0), history: histories[0] },
        { rating: 1, reviewTime: dayAfter(3), history: histories[1] },
        { rating: 5, reviewTime: dayAfter(5), history: histories[2] },
      ],
    })

    expect(steps).toHaveLength(3)
    steps.forEach((step, index) => {
      expect(step.reviewInput.history).toBe(histories[index])
    })
    // Forward matches the same reviews run one by one.
    let card = core.newCard({ now })
    const reviewed = histories.map((entries, index) => {
      const grade = ([4, 1, 5] as const)[index]
      const result = core.review({
        card,
        grade,
        now: dayAfter([0, 3, 5][index]),
        history: entries,
      })
      card = result.card
      return result
    })
    expect(results).toEqual(reviewed)
  })

  it('validates every forward item before the first step', () => {
    const { core, steps } = createHistoryCore()
    expect(() =>
      core.forward({
        history: [
          { rating: 4, reviewTime: dayAfter(0), history: [] },
          {
            rating: 4,
            reviewTime: dayAfter(1),
            history: [{ rating: 'x' }] as never,
          },
        ],
      })
    ).toThrow('Expected review history')
    expect(steps).toHaveLength(0)
  })

  it('reads the history of a standalone interval query for every stepped grade', () => {
    const steps: SM2SixGradeHistoryStepInput[] = []
    const seen: Seen[] = []
    const inputs: object[] = []
    const core = defineScheduler({
      model: createSM2SixGradeHistoryModel((input) => steps.push(input)),
      chrono: dateChrono,
    })
      .use(
        createHistoryMiddleware(seen),
        defineMiddleware({
          name: Symbol('input-probe'),
          handlers: {
            nextInterval(ctx, next) {
              inputs.push(ctx.input)
              next()
            },
          },
        }),
        stepAllGradesMiddleware
      )
      .create({ config: sixGradeConfig })
    const card = core.newCard({ now })
    const { card: reviewed } = core.review({ card, grade: 4, now, history })
    steps.length = 0

    const days = core.nextInterval(reviewed, 0.9, {
      card,
      grade: 4,
      elapsedDays: 0,
      history,
    })

    expect(days).toBe(daysAfter(reviewed.dueAt))
    // Grade 4 reuses the given state; the others step with the same history.
    expect(steps.map((step) => step.rating)).toEqual([0, 1, 2, 3, 5])
    expect(steps.every((step) => step.reviewInput.history === history)).toBe(
      true
    )
    expect(seen.at(-1)).toEqual({ handler: 'nextInterval', history })
    expect(inputs.at(-1)).toEqual({
      card,
      grade: 4,
      desiredRetention: 0.9,
      history,
    })
    expect(Object.isFrozen(inputs.at(-1))).toBe(true)

    expect(() =>
      // @ts-expect-error the scheduler requires history
      core.nextInterval(reviewed, 0.9, { card, grade: 4, elapsedDays: 0 })
    ).toThrow('Expected review history')
  })

  it('validates review input on review and preview', () => {
    const { core, steps } = createHistoryCore()
    const card = core.newCard({ now })

    // @ts-expect-error history is required
    expect(() => core.review({ card, grade: 4, now })).toThrow(SRSSchemaError)
    expect(() =>
      core.review({
        card,
        grade: 4,
        now,
        history: [{ rating: 4 }] as never,
      })
    ).toThrow('Expected review history')
    // Preview validates eagerly, before any grade is consumed.
    // @ts-expect-error history is required
    expect(() => core.preview({ card, now })).toThrow('Expected review history')
    expect(steps).toHaveLength(0)
  })

  it('keeps review input read-only for handlers and the model', () => {
    const writeHistory = (input: object) => {
      ;(input as { history: ReviewHistory }).history = []
    }
    const historyScheduler = defineScheduler({
      model: SM2SixGradeHistoryModel,
      chrono: dateChrono,
    })
    const reviewWriter = historyScheduler
      .use(
        defineMiddleware({
          name: Symbol('review-writer'),
          schema: { reviewInput: historyReviewInputSchema },
          handlers: {
            review(ctx, next) {
              writeHistory(ctx.input)
              next()
            },
          },
        })
      )
      .create({ config: sixGradeConfig })
    const intervalWriter = historyScheduler
      .use(
        defineMiddleware({
          name: Symbol('interval-writer'),
          schema: { reviewInput: historyReviewInputSchema },
          handlers: {
            nextInterval(ctx, next) {
              writeHistory(ctx.input)
              next()
            },
          },
        })
      )
      .create({ config: sixGradeConfig })
    const card = reviewWriter.newCard({ now })

    expect(() => reviewWriter.review({ card, grade: 4, now, history })).toThrow(
      TypeError
    )
    expect(() =>
      intervalWriter.review({ card, grade: 4, now, history })
    ).toThrow(TypeError)
    expect(() =>
      intervalWriter.nextInterval(card, 0.9, {
        card,
        grade: 4,
        elapsedDays: 0,
        history,
      })
    ).toThrow(TypeError)

    const modelWriter = defineScheduler({
      model: createSM2SixGradeHistoryModel((input) =>
        writeHistory(input.reviewInput)
      ),
      chrono: dateChrono,
    }).create({ config: sixGradeConfig })
    expect(() =>
      modelWriter.review({
        card: modelWriter.newCard({ now }),
        grade: 4,
        now,
        history,
      })
    ).toThrow(TypeError)
  })

  it('types model.step and model.forward review input from the model schema', () => {
    const core = SM2SixGradeHistoryModel.create({ config: sixGradeConfig })
    expectTypeOf<
      Parameters<typeof core.step>[0]['reviewInput']
    >().toEqualTypeOf<Readonly<HistoryReviewInput>>()
    expectTypeOf<
      Parameters<typeof core.forward>[0]['history'][number]['reviewInput']
    >().toEqualTypeOf<Readonly<HistoryReviewInput>>()
    expectTypeOf(SM2SixGradeHistoryModel.schema.reviewInput).toEqualTypeOf<
      typeof historyReviewInputSchema | undefined
    >()

    const [first, second] = core.forward({
      history: [
        { rating: 4, deltaT: 0, reviewInput: { history: [] } },
        { rating: 4, deltaT: 1, reviewInput: { history } },
      ],
    })
    const plain = SM2SixGradeModel.create({ config: sixGradeConfig }).forward({
      history: [
        { rating: 4, deltaT: 0 },
        { rating: 4, deltaT: 1 },
      ],
    })
    expect(first).toEqual(plain[0])
    expect(second.easeFactor).toBeCloseTo(
      plain[1].easeFactor - HISTORY_LAPSE_PENALTY
    )
    expect(() =>
      // @ts-expect-error reviewInput is required by this model
      core.step({ memoryState: null, rating: 4, elapsedDays: 0 })
    ).toThrow(TypeError)
  })
})

describe('review input schemas', () => {
  it('parses each distinct schema once and gives the model its own output', () => {
    const countSchema = defineSchema<
      HistoryReviewInput,
      { readonly history: number }
    >((value) => {
      const result = historyReviewInputSchema['~standard'].validate(value)
      if (result.issues) return result
      return { value: { history: result.value.history.length } }
    })
    const counted: number[] = []
    const steps: SM2SixGradeHistoryStepInput[] = []
    const core = defineScheduler({
      model: createSM2SixGradeHistoryModel((input) => steps.push(input)),
      chrono: dateChrono,
    })
      .use(
        defineMiddleware({
          name: Symbol('count'),
          schema: { reviewInput: countSchema },
          handlers: {
            review(ctx, next) {
              expectTypeOf(ctx.input.history).toEqualTypeOf<number>()
              counted.push(ctx.input.history)
              next()
            },
          },
        })
      )
      .create({ config: sixGradeConfig })
    const validate = vi.spyOn(historyReviewInputSchema['~standard'], 'validate')
    try {
      core.review({ card: core.newCard({ now }), grade: 4, now, history })
      // Once for the model schema, once inside the middleware schema.
      expect(validate).toHaveBeenCalledTimes(2)
    } finally {
      validate.mockRestore()
    }
    // Later schemas win on ctx.input; the model keeps its own output.
    expect(counted).toEqual([history.length])
    expect(steps[0].reviewInput).toEqual({ history })
  })

  it('merges fields of several schemas and exposes them on the scheduler', () => {
    const hints: (number | undefined)[] = []
    const scheduler = defineScheduler({
      model: SM2SixGradeHistoryModel,
      chrono: dateChrono,
    }).use(
      defineMiddleware({
        name: Symbol('hint'),
        schema: { reviewInput: hintSchema },
        handlers: {
          review(ctx, next) {
            expectTypeOf(ctx.input.hint).toEqualTypeOf<number | undefined>()
            hints.push(ctx.input.hint)
            next()
          },
        },
      })
    )
    expectTypeOf<SchedulerReviewInputOf<typeof scheduler>>().toEqualTypeOf<{
      readonly history: ReviewHistory
      readonly hint?: number
    }>()
    expect(scheduler.schema.reviewInput.parse({ history, hint: 1 })).toEqual({
      history,
      hint: 1,
    })
    expect(scheduler.schema.reviewInput.safeParse(1)).toEqual({
      success: false,
      issues: [{ message: 'Expected review input object' }],
    })

    const core = scheduler.create({ config: sixGradeConfig })
    const card = core.newCard({ now })
    core.review({ card, grade: 4, now, history, hint: 2 })
    core.review({ card, grade: 4, now, history })
    expect(hints).toEqual([2, undefined])
    expect(() =>
      core.review({ card, grade: 4, now, history, hint: Number.NaN })
    ).toThrow('Expected finite hint')
  })

  it('rejects fields that shadow core keys', () => {
    const coreKeys = [
      'card',
      'grade',
      'now',
      'desiredRetention',
      'rating',
      'reviewTime',
      'elapsedDays',
    ]
    for (const key of coreKeys) {
      const shadow = defineMiddleware({
        name: Symbol(key),
        schema: {
          reviewInput: defineSchema<object>(() => ({ value: { [key]: 1 } })),
        },
      })
      const core = defineScheduler({ model: SM2Model, chrono: dateChrono })
        .use(shadow)
        .create({ config: sm2Config })
      expect(() =>
        core.review({ card: core.newCard({ now }), grade: Rating.Good, now })
      ).toThrow(`Review input cannot define ${key}`)
    }

    const nowSchema = defineSchema<{ readonly now?: Date }>(() => ({
      value: {},
    }))
    defineMiddleware({
      name: Symbol('shadow-now'),
      // @ts-expect-error review input fields cannot shadow `now`
      schema: { reviewInput: nowSchema },
    })
    defineModel({
      name: 'shadow-now',
      schema: {
        config: SM2Model.schema.config,
        memoryState: SM2Model.schema.memoryState,
        // @ts-expect-error review input fields cannot shadow `now`
        reviewInput: nowSchema,
      },
      defaultValue: SM2Model.defaultValue,
      create: SM2Model.create,
    })
  })

  it('lets the last use of a reused schema win, as its type says', () => {
    const reads: Read[] = []
    const scheduler = defineScheduler({ model: SM2Model, chrono: dateChrono })
      .use(createListMiddleware('a', reads))
      .use(createCountMiddleware('b', reads))
      .use(createListMiddleware('c', reads))
    const parsed = scheduler.schema.reviewInput.parse({ history })
    expectTypeOf(parsed.history).toEqualTypeOf<ReviewHistory>()
    expect(parsed).toEqual({ history })

    const core = scheduler.create({ config: sm2Config })
    const plain = defineScheduler({ model: SM2Model, chrono: dateChrono })
      .create({ config: sm2Config })
      .review({ card: core.newCard({ now }), grade: Rating.Good, now })
    const validate = vi.spyOn(historyReviewInputSchema['~standard'], 'validate')
    let result: ReturnType<typeof core.review>
    try {
      result = core.review({
        card: core.newCard({ now }),
        grade: Rating.Good,
        now,
        history,
      })
      // A reused schema still runs once per review.
      expect(validate).toHaveBeenCalledTimes(1)
    } finally {
      validate.mockRestore()
    }

    expect(reads).toEqual([
      ['a', [1, 4]],
      ['a:interval', history.length],
      ['b', history.length],
      ['b:interval', history.length],
      ['c', [1, 4]],
      ['c:interval', history.length],
    ])
    expect(daysAfter(result.card.dueAt)).toBe(
      daysAfter(plain.card.dueAt) + 2 * history.length
    )
  })

  it('keeps a model schema reused after an overriding middleware', () => {
    const reads: Read[] = []
    const steps: SM2SixGradeHistoryStepInput[] = []
    const scheduler = defineScheduler({
      model: createSM2SixGradeHistoryModel((input) => steps.push(input)),
      chrono: dateChrono,
    })
      .use(createCountMiddleware('count', reads))
      .use(createListMiddleware('list', reads))
    const parsed = scheduler.schema.reviewInput.parse({ history })
    expectTypeOf(parsed.history).toEqualTypeOf<ReviewHistory>()
    expect(parsed).toEqual({ history })

    const core = scheduler.create({ config: sixGradeConfig })
    core.review({ card: core.newCard({ now }), grade: 4, now, history })
    expect(steps.map((step) => step.reviewInput)).toEqual([{ history }])
    expect(reads).toEqual([
      ['count', history.length],
      ['count:interval', history.length],
      ['list', [1, 4]],
      ['list:interval', history.length],
    ])
  })

  it('gives each handler its own schema output in reviews and interval queries', () => {
    const reads: Read[] = []
    const merged: object[] = []
    const scoped: object[] = []
    const core = defineScheduler({ model: SM2Model, chrono: dateChrono })
      .use(
        createListMiddleware('list', reads),
        defineMiddleware({
          name: Symbol('scoped-probe'),
          schema: { reviewInput: historyReviewInputSchema },
          handlers: {
            nextInterval(ctx, next) {
              scoped.push(ctx.input)
              next()
            },
            review(ctx, next) {
              scoped.push(ctx.input)
              next()
            },
          },
        }),
        createCountMiddleware('count', reads),
        defineMiddleware({
          name: Symbol('merged-probe'),
          handlers: {
            nextInterval(ctx, next) {
              merged.push(ctx.input)
              next()
            },
          },
        })
      )
      .create({ config: sm2Config })
    const plain = defineScheduler({
      model: SM2Model,
      chrono: dateChrono,
    }).create({ config: sm2Config })
    const card = core.newCard({ now })

    const result = core.review({ card, grade: Rating.Good, now, history })
    const reviewed = plain.review({ card, grade: Rating.Good, now })
    expect(reads).toEqual([
      ['list', [1, 4]],
      ['list:interval', history.length],
      ['count', history.length],
      ['count:interval', history.length],
    ])
    // The list policy writes the shared scheduledDays from its own view.
    expect(daysAfter(result.card.dueAt)).toBe(
      daysAfter(reviewed.card.dueAt) + history.length
    )
    // Without a schema of its own, a handler reads the merged fields.
    expect(merged.at(-1)).toMatchObject({ grade: Rating.Good, history: 2 })
    expect(scoped).toHaveLength(2)
    for (const input of scoped) {
      expect(input).toMatchObject({ card, grade: Rating.Good, now, history })
      expect(() => {
        ;(input as { history: unknown }).history = []
      }).toThrow(TypeError)
    }

    reads.length = 0
    scoped.length = 0
    const days = core.nextInterval(result.card, 0.9, {
      card,
      grade: Rating.Good,
      elapsedDays: 0,
      history,
    })
    expect(days).toBe(
      plain.nextInterval(result.card, 0.9, {
        card,
        grade: Rating.Good,
        elapsedDays: 0,
      }) + history.length
    )
    expect(reads).toEqual([
      ['list:interval', history.length],
      ['count:interval', history.length],
    ])
    expect(merged.at(-1)).toEqual({
      card,
      grade: Rating.Good,
      desiredRetention: 0.9,
      history: 2,
    })
    expect(scoped).toEqual([
      { card, grade: Rating.Good, desiredRetention: 0.9, history },
    ])
    expect(Object.isFrozen(scoped[0])).toBe(true)
  })

  it('scopes handler output once per preview and per forward item', () => {
    const reads: Read[] = []
    const core = defineScheduler({ model: SM2Model, chrono: dateChrono })
      .use(createListMiddleware('list', reads))
      .use(createCountMiddleware('count', reads))
      .create({ config: sm2Config })
    const card = core.newCard({ now })
    const validateList = vi.spyOn(
      historyReviewInputSchema['~standard'],
      'validate'
    )
    const validateCount = vi.spyOn(historyCountSchema['~standard'], 'validate')
    let items: ReturnType<typeof core.review>[]
    try {
      items = Array.from(core.preview({ card, now, history }))
      expect(validateList).toHaveBeenCalledTimes(1)
      expect(validateCount).toHaveBeenCalledTimes(1)
    } finally {
      validateList.mockRestore()
      validateCount.mockRestore()
    }
    expect(reads.filter(([handler]) => handler === 'list')).toEqual(
      items.map(() => ['list', [1, 4]])
    )

    reads.length = 0
    const histories: ReviewHistory[] = [[], history]
    const results = core.forward({
      history: [
        { rating: Rating.Good, reviewTime: dayAfter(0), history: histories[0] },
        { rating: Rating.Good, reviewTime: dayAfter(3), history: histories[1] },
      ],
    })
    expect(reads.filter(([handler]) => handler.startsWith('list'))).toEqual([
      ['list', []],
      ['list:interval', 0],
      ['list', [1, 4]],
      ['list:interval', history.length],
    ])
    expect(reads.filter(([handler]) => handler === 'count')).toEqual([
      ['count', 0],
      ['count', history.length],
    ])
    let next = card
    const reviewed = histories.map((entries, index) => {
      const result = core.review({
        card: next,
        grade: Rating.Good,
        now: dayAfter([0, 3][index]),
        history: entries,
      })
      next = result.card
      return result
    })
    expect(results).toEqual(reviewed)
  })
})

describe('raw review input accepted by every schema', () => {
  /** Reads `history` when given, and defaults to no entries; own schema. */
  function createOptionalListMiddleware(name: string, reads: Read[]) {
    return defineMiddleware({
      name: Symbol(name),
      schema: {
        reviewInput: defineSchema<
          { readonly history?: ReviewHistory },
          HistoryReviewInput
        >((value) =>
          isObject(value) && value.history === undefined
            ? { value: { history: [] } }
            : historyReviewInputSchema['~standard'].validate(value)
        ),
      },
      handlers: {
        review(ctx, next) {
          expectTypeOf(ctx.input.history).toEqualTypeOf<ReviewHistory>()
          reads.push([name, ctx.input.history.length])
          next()
        },
      },
    })
  }

  /** Takes `history` as the number of entries the application counted. */
  const historyTotalMiddleware = defineMiddleware({
    name: Symbol('history-total'),
    schema: {
      reviewInput: defineSchema<{ readonly history: number }>((value) => {
        const history = isObject(value) ? value.history : undefined
        return isFiniteNumber(history)
          ? { value: { history } }
          : { issues: [{ message: 'Expected history total' }] }
      }),
    },
  })

  const base = defineScheduler({ model: SM2Model, chrono: dateChrono })

  it('requires a key that one schema requires, however it is registered', () => {
    const reads: Read[] = []
    const required = createListMiddleware('required', reads)
    const optional = createOptionalListMiddleware('optional', reads)
    const chained = base.use(required).use(optional)
    const single = base.use(required, optional)
    const reversed = base.use(optional).use(required)
    const modelFirst = defineScheduler({
      model: SM2SixGradeHistoryModel,
      chrono: dateChrono,
    }).use(optional)
    type Required = { readonly history: ReviewHistory }
    expectTypeOf<
      SchedulerReviewInputOf<typeof chained>
    >().toEqualTypeOf<Required>()
    expectTypeOf<
      SchedulerReviewInputOf<typeof single>
    >().toEqualTypeOf<Required>()
    expectTypeOf<
      SchedulerReviewInputOf<typeof reversed>
    >().toEqualTypeOf<Required>()
    expectTypeOf<
      SchedulerReviewInputOf<typeof modelFirst>
    >().toEqualTypeOf<Required>()
    expectTypeOf<
      SchemaInput<
        SchedulerEnvFor<
          typeof SM2SixGradeHistoryModel,
          typeof dateChrono,
          readonly [typeof optional]
        >['reviewInput']
      >
    >().toEqualTypeOf<Required>()

    const chainedCore = chained.create({ config: sm2Config })
    const singleCore = single.create({ config: sm2Config })
    const card = chainedCore.newCard({ now })
    expect(() =>
      // @ts-expect-error the required schema rejects a missing history
      chainedCore.review({ card, grade: Rating.Good, now })
    ).toThrow('Expected review history')
    expect(() =>
      // @ts-expect-error and an undefined one
      singleCore.review({ card, grade: Rating.Good, now, history: undefined })
    ).toThrow('Expected review history')
    chainedCore.review({ card, grade: Rating.Good, now, history })
    singleCore.review({ card, grade: Rating.Good, now, history })
    expect(reads).toEqual([
      ['required', [1, 4]],
      ['required:interval', history.length],
      ['optional', history.length],
      ['required', [1, 4]],
      ['required:interval', history.length],
      ['optional', history.length],
    ])
    const modelCore = modelFirst.create({ config: sixGradeConfig })
    expect(() =>
      // @ts-expect-error the model schema rejects a missing history
      modelCore.review({ card: modelCore.newCard({ now }), grade: 4, now })
    ).toThrow('Expected review history')
  })

  it('keeps output precedence and optional defaults', () => {
    const reads: Read[] = []
    const optional = createOptionalListMiddleware('optional', reads)
    const counted = base
      .use(optional)
      .use(createCountMiddleware('count', reads))
    expectTypeOf<SchedulerReviewInputOf<typeof counted>>().toEqualTypeOf<{
      readonly history: ReviewHistory
    }>()
    const parsed = counted.schema.reviewInput.parse({ history })
    expectTypeOf(parsed.history).toEqualTypeOf<number>()
    expect(parsed).toEqual({ history: history.length })
    expect(() => counted.schema.reviewInput.parse({})).toThrow(
      'Expected review history'
    )

    const defaulted = base.use(optional).use(
      createOptionalListMiddleware('other', reads),
      defineMiddleware({
        name: Symbol('hint'),
        schema: { reviewInput: hintSchema },
      })
    )
    expectTypeOf<SchedulerReviewInputOf<typeof defaulted>>().toEqualTypeOf<{
      readonly history?: ReviewHistory
      readonly hint?: number
    }>()
    expectTypeOf(
      defaulted.schema.reviewInput.parse({}).history
    ).toEqualTypeOf<ReviewHistory>()
    const core = defaulted.create({ config: sm2Config })
    const card = core.newCard({ now })
    const plain = base.create({ config: sm2Config })
    const reviewed = core.review({ card, grade: Rating.Good, now })
    expect(reviewed).toEqual(plain.review({ card, grade: Rating.Good, now }))
    expect(reads).toEqual([
      ['optional', 0],
      ['other', 0],
    ])
    expect(Array.from(core.preview({ card, now }))).toHaveLength(4)
    expect(
      core.forward({ history: [{ rating: Rating.Good, reviewTime: now }] })
    ).toHaveLength(1)
    expect(
      core.nextInterval(reviewed.card, 0.9, {
        card,
        grade: Rating.Good,
        elapsedDays: 0,
      })
    ).toBe(
      plain.nextInterval(reviewed.card, 0.9, {
        card,
        grade: Rating.Good,
        elapsedDays: 0,
      })
    )
  })

  it('intersects the value types of a key shared by several schemas', () => {
    const list = createListMiddleware('list', [])
    const single = base.use(list, historyTotalMiddleware)
    const chained = base.use(list).use(historyTotalMiddleware)
    type Conflict = { readonly history: ReviewHistory & number }
    expectTypeOf<
      SchedulerReviewInputOf<typeof single>
    >().toEqualTypeOf<Conflict>()
    expectTypeOf<
      SchedulerReviewInputOf<typeof chained>
    >().toEqualTypeOf<Conflict>()

    const core = chained.create({ config: sm2Config })
    const card = core.newCard({ now })
    expect(() =>
      // @ts-expect-error a list is not a total
      core.review({ card, grade: Rating.Good, now, history })
    ).toThrow('Expected history total')
    expect(() =>
      // @ts-expect-error and a total is not a list
      core.review({ card, grade: Rating.Good, now, history: 2 })
    ).toThrow('Expected review history')
  })

  it('requires it in previews, forward items and standalone interval queries', () => {
    const reads: Read[] = []
    const core = base
      .use(createListMiddleware('required', reads))
      .use(createOptionalListMiddleware('optional', reads))
      .create({ config: sm2Config })
    const card = core.newCard({ now })
    const reviewed = core.review({ card, grade: Rating.Good, now, history })

    expect(() =>
      // @ts-expect-error a preview needs the history too
      core.preview({ card, now })
    ).toThrow('Expected review history')
    expect(() =>
      core.forward({
        // @ts-expect-error so does every forward item
        history: [{ rating: Rating.Good, reviewTime: now }],
      })
    ).toThrow('Expected review history')
    const context = {
      card,
      grade: Rating.Good,
      elapsedDays: 0,
      history,
    } as const
    expect(() =>
      // @ts-expect-error and a standalone interval query
      core.nextInterval(reviewed.card, 0.9, {
        card,
        grade: Rating.Good,
        elapsedDays: 0,
      })
    ).toThrow('Expected review history')
    expect(core.nextInterval(reviewed.card, 0.9, context)).toBeGreaterThan(0)
  })
})

describe('review input output order', () => {
  const base = defineScheduler({ model: SM2Model, chrono: dateChrono })
  type ListOrCount = ReviewHistory | number | undefined

  it('keeps an earlier value when a later schema leaves its optional key out', () => {
    const list = createListMiddleware('list', [])
    const omitted = createOptionalCountMiddleware('omitted', omittedCountSchema)
    const chained = base.use(list).use(omitted)
    const grouped = base.use(list, omitted)
    const modelFirst = defineScheduler({
      model: SM2SixGradeHistoryModel,
      chrono: dateChrono,
    }).use(omitted)

    const parsed = chained.schema.reviewInput.parse({ history })
    expectTypeOf(parsed.history).toEqualTypeOf<ListOrCount>()
    expectTypeOf(
      grouped.schema.reviewInput.parse({ history }).history
    ).toEqualTypeOf<ListOrCount>()
    expectTypeOf(
      modelFirst.schema.reviewInput.parse({ history }).history
    ).toEqualTypeOf<ListOrCount>()
    // @ts-expect-error the left-out count keeps the earlier list
    const count: number | undefined = parsed.history
    expect(count).toBe(history)
    expect(parsed).toStrictEqual({ history })
    expect(grouped.schema.reviewInput.parse({ history })).toStrictEqual({
      history,
    })
    expect(modelFirst.schema.reviewInput.parse({ history })).toStrictEqual({
      history,
    })

    // An explicit `undefined` replaces it instead.
    const cleared = createOptionalCountMiddleware(
      'cleared',
      undefinedCountSchema
    )
    const clearedParsed = base
      .use(list)
      .use(cleared)
      .schema.reviewInput.parse({ history })
    expectTypeOf(clearedParsed.history).toEqualTypeOf<ListOrCount>()
    expect(clearedParsed).toStrictEqual({ history: undefined })
    expect(
      base.use(list, cleared).schema.reviewInput.parse({ history })
    ).toStrictEqual({ history: undefined })
  })

  it('gives each handler only the fields its own schema returned', () => {
    const reads: Read[] = []
    const list = createListMiddleware('list', reads)
    const omitted = createOptionalCountMiddleware(
      'omitted',
      omittedCountSchema,
      reads
    )
    const core = base.use(list).use(omitted).create({ config: sm2Config })
    const card = core.newCard({ now })

    const result = core.review({ card, grade: Rating.Good, now, history })
    expect(reads).toEqual([
      ['list', [1, 4]],
      ['list:interval', history.length],
      ['omitted', 'absent'],
      ['omitted:interval', 'absent'],
    ])
    reads.length = 0
    core.nextInterval(result.card, 0.9, {
      card,
      grade: Rating.Good,
      elapsedDays: 0,
      history,
    })
    core.forward({
      history: [
        { rating: Rating.Good, reviewTime: dayAfter(0), history: [] },
        { rating: Rating.Good, reviewTime: dayAfter(3), history },
      ],
    })
    expect(reads.filter(([handler]) => handler.startsWith('omitted'))).toEqual([
      ['omitted:interval', 'absent'],
      ['omitted', 'absent'],
      ['omitted:interval', 'absent'],
      ['omitted', 'absent'],
      ['omitted:interval', 'absent'],
    ])

    // A grouped count returned as `undefined` reads it; the others keep theirs.
    reads.length = 0
    base
      .use(
        list,
        omitted,
        createOptionalCountMiddleware('cleared', undefinedCountSchema, reads)
      )
      .create({ config: sm2Config })
      .review({ card, grade: Rating.Good, now, history })
    expect(reads).toEqual([
      ['list', [1, 4]],
      ['list:interval', history.length],
      ['omitted', 'absent'],
      ['omitted:interval', 'absent'],
      ['cleared', undefined],
      ['cleared:interval', undefined],
    ])

    // Fields of other schemas stay out next to the core fields.
    const inputs: object[] = []
    const hinted = defineScheduler({
      model: SM2SixGradeHistoryModel,
      chrono: dateChrono,
    })
      .use(
        defineMiddleware({
          name: Symbol('hint-probe'),
          schema: { reviewInput: hintSchema },
          handlers: {
            nextInterval(ctx, next) {
              inputs.push(ctx.input)
              next()
            },
          },
        })
      )
      .create({ config: sixGradeConfig })
    const sixGradeCard = hinted.newCard({ now })
    const reviewed = hinted.review({
      card: sixGradeCard,
      grade: 4,
      now,
      history,
      hint: 1,
    })
    expect(inputs.at(-1)).not.toHaveProperty('history')
    hinted.nextInterval(reviewed.card, 0.9, {
      card: sixGradeCard,
      grade: 4,
      elapsedDays: 0,
      history,
      hint: 1,
    })
    expect(inputs.at(-1)).toStrictEqual({
      card: sixGradeCard,
      grade: 4,
      desiredRetention: 0.9,
      hint: 1,
    })
  })

  it('lets the last of grouped middleware win, as chained use() does', () => {
    const reads: Read[] = []
    const list = createListMiddleware('list', reads)
    const count = createCountMiddleware('count', reads)
    const together = base.use(list, count)
    const separately = base.use(list).use(count)
    const togetherValue = together.schema.reviewInput.parse({ history }).history
    const separateValue = separately.schema.reviewInput.parse({
      history,
    }).history
    expectTypeOf(togetherValue).toEqualTypeOf<number>()
    expectTypeOf(separateValue).toEqualTypeOf<number>()
    expect([togetherValue, separateValue]).toEqual([
      history.length,
      history.length,
    ])

    const listLast = base.use(count, list)
    const listValue = listLast.schema.reviewInput.parse({ history }).history
    expectTypeOf(listValue).toEqualTypeOf<ReviewHistory>()
    expect(listValue).toBe(history)
    // In order, a later required key replaces an optional one, and a later
    // optional key falls back to the one before it.
    const omitted = createOptionalCountMiddleware('omitted', omittedCountSchema)
    expectTypeOf(
      base.use(omitted, list).schema.reviewInput.parse({ history }).history
    ).toEqualTypeOf<ReviewHistory>()
    expectTypeOf<
      SchemaOutput<
        SchedulerEnvFor<
          typeof SM2SixGradeHistoryModel,
          typeof dateChrono,
          readonly [typeof list, typeof count]
        >['reviewInput']
      >['history']
    >().toEqualTypeOf<number>()
    expectTypeOf<
      SchemaOutput<
        SchedulerEnvFor<
          typeof SM2SixGradeHistoryModel,
          typeof dateChrono,
          readonly [typeof count, typeof omitted]
        >['reviewInput']
      >['history']
    >().toEqualTypeOf<number | undefined>()

    const core = together.create({ config: sm2Config })
    core.review({
      card: core.newCard({ now }),
      grade: Rating.Good,
      now,
      history,
    })
    expect(reads).toEqual([
      ['list', [1, 4]],
      ['list:interval', history.length],
      ['count', history.length],
      ['count:interval', history.length],
    ])
  })

  it('takes the fields of middleware in unknown order as optional', () => {
    const list = createListMiddleware('list', [])
    const count = createCountMiddleware('count', [])
    type ListOrCountMiddleware = typeof list | typeof count
    const countFirst: readonly ListOrCountMiddleware[] = [count, list]
    const listFirst: readonly ListOrCountMiddleware[] = [list, count]
    const spread = base.use(...countFirst)
    expectTypeOf<SchedulerReviewInputOf<typeof spread>>().toEqualTypeOf<{
      readonly history: ReviewHistory
    }>()
    const listValue = spread.schema.reviewInput.parse({ history }).history
    expectTypeOf(listValue).toEqualTypeOf<ListOrCount>()
    expect(listValue).toBe(history)
    expect(
      base.use(...listFirst).schema.reviewInput.parse({ history })
    ).toEqual({ history: history.length })

    // A field known to come first keeps its type next to theirs.
    expectTypeOf(
      base
        .use(list)
        .use(...listFirst)
        .schema.reviewInput.parse({ history }).history
    ).toEqualTypeOf<ListOrCount>()
    expectTypeOf<
      SchemaOutput<
        SchedulerEnvFor<
          typeof SM2SixGradeHistoryModel,
          typeof dateChrono,
          readonly ListOrCountMiddleware[]
        >['reviewInput']
      >['history']
    >().toEqualTypeOf<ListOrCount>()
  })
})

describe('review input regression', () => {
  function createSpyModel(stepInputs: object[]) {
    return defineModel({
      name: 'sm2-spy',
      schema: SM2Model.schema,
      defaultValue: SM2Model.defaultValue,
      create(ctx) {
        const core = SM2Model.create(ctx)
        return {
          ...core,
          step(input) {
            stepInputs.push(input)
            return core.step(input)
          },
        }
      },
    })
  }

  it('keeps scheduler inputs and model steps unchanged without review input', () => {
    const stepInputs: object[] = []
    const scheduler = defineScheduler({
      model: createSpyModel(stepInputs),
      chrono: dateChrono,
    })
    const core = scheduler.create({ config: sm2Config })
    expectTypeOf<keyof Parameters<typeof core.review>[0]>().toEqualTypeOf<
      'card' | 'grade' | 'now'
    >()
    expectTypeOf<keyof Parameters<typeof core.preview>[0]>().toEqualTypeOf<
      'card' | 'now'
    >()
    expectTypeOf<
      keyof Parameters<typeof core.forward>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime'>()
    expectTypeOf<keyof Parameters<typeof core.nextInterval>[2]>().toEqualTypeOf<
      'card' | 'grade' | 'elapsedDays'
    >()
    expectTypeOf<Parameters<typeof core.model.step>[0]>().toEqualTypeOf<
      ModelStepInput<SM2State>
    >()
    expect(scheduler.schema.reviewInput).toBeUndefined()

    const card = core.newCard({ now })
    core.review({ card, grade: Rating.Good, now })
    Array.from(core.preview({ card, now }))
    expect(stepInputs).toHaveLength(5)
    expect(stepInputs.every((input) => !('reviewInput' in input))).toBe(true)
  })

  it('gives middleware-only review input to handlers but not to an old model', () => {
    const stepInputs: object[] = []
    const hints: (number | undefined)[] = []
    const core = defineScheduler({
      model: createSpyModel(stepInputs),
      chrono: dateChrono,
    })
      .use(
        defineMiddleware({
          name: Symbol('hint'),
          schema: { reviewInput: hintSchema },
          handlers: {
            nextInterval(ctx, next) {
              hints.push(ctx.input.hint)
              next()
            },
          },
        })
      )
      .create({ config: sm2Config })
    const plain = defineScheduler({
      model: SM2Model,
      chrono: dateChrono,
    }).create({ config: sm2Config })
    const card = core.newCard({ now })

    expect(core.review({ card, grade: Rating.Good, now, hint: 3 })).toEqual(
      plain.review({ card, grade: Rating.Good, now })
    )
    expect(Array.from(core.preview({ card, now }))).toEqual(
      Array.from(plain.preview({ card, now }))
    )
    const forwardHistory = [
      { rating: Rating.Good, reviewTime: dayAfter(0), hint: 1 },
      { rating: Rating.Again, reviewTime: dayAfter(2) },
    ] as const
    expect(core.forward({ history: forwardHistory })).toEqual(
      plain.forward({ history: forwardHistory })
    )
    expect(hints).toEqual([
      3,
      undefined,
      undefined,
      undefined,
      undefined,
      1,
      undefined,
    ])
    expect(stepInputs.every((input) => !('reviewInput' in input))).toBe(true)
  })
})
