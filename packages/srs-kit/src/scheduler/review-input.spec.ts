import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { dateChrono } from '@/chrono/presets/date/chrono.js'
import {
  type AnyMiddleware,
  defineMiddleware,
  type ReviewCandidateContext,
  type ReviewMiddlewareContext,
} from '@/middleware/index.js'
import {
  type AnyModel,
  type AnyModelCore,
  defineModel,
  type ModelCore,
  type ModelStepInput,
} from '@/model/index.js'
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
  HISTORY_LAPSE_PENALTY,
  type HistoryReviewInput,
  historyReviewInputSchema,
  type ReviewHistory,
  SM2SixGradeHistoryModel,
} from '@/model/sm2-six-grade-history.test.js'
import { Rating } from '@/primitives/rating.js'
import {
  type AnyReviewInputSchema,
  defineSchema,
  isFiniteNumber,
  isObject,
  type SchemaInput,
  type SchemaOutput,
  type SRSSchema,
  SRSSchemaError,
  type StandardSchemaV1,
} from '@/schema/index.js'
import { defineScheduler } from './define-scheduler.js'
import type { SchedulerEnvFor, SchedulerReviewInputOf } from './infer.js'
import type {
  AnySchedulerCore,
  BlankSchedulerEnv,
  SchedulerCreate,
} from './scheduler.js'

const now = new Date('2026-01-01T00:00:00Z')
const dayAfter = (days: number) => new Date(now.getTime() + days * 86_400_000)
const daysAfter = (date: Date) => (date.getTime() - now.getTime()) / 86_400_000
const sixGradeConfig = { weights: SM2_SIX_GRADE_DEFAULT_WEIGHTS }
const sm2Config = { weights: SM2_DEFAULT_WEIGHTS }
const base = defineScheduler({ model: SM2Model, chrono: dateChrono })
const plain = base.create({ config: sm2Config })
const withHistoryModel = defineScheduler({
  model: SM2SixGradeHistoryModel,
  chrono: dateChrono,
})
const plainSixGrade = defineScheduler({
  model: SM2SixGradeModel,
  chrono: dateChrono,
}).create({ config: sixGradeConfig })

/** One lapse (rating below 3) and one pass. */
const history: ReviewHistory = [
  { rating: 1, elapsedDays: 3 },
  { rating: 4, elapsedDays: 1 },
]

/** A handler and the `ctx.input` it read. */
type Read = readonly [handler: string, input: object]

/** Each read's value under `key`, `-` where its input has no such key. */
const valuesOf = (reads: readonly Read[], key: string) =>
  reads.map(([handler, input]) => [
    handler,
    key in input ? (input as Record<string, unknown>)[key] : '-',
  ])

/** Handlers and the model only read the fields they receive. */
const expectReadOnly = (input: object) => {
  for (const key of Object.keys(input)) {
    expect(() => {
      ;(input as Record<string, unknown>)[key] = 0
    }).toThrow(TypeError)
  }
}

/**
 * Records each `ctx.input`, read through its own schema if it has one; a
 * `history` list adds a day per entry to the interval.
 */
function createReader<
  Schema extends AnyReviewInputSchema | undefined = undefined,
>(name: string, reads: Read[] = [], schema?: Schema) {
  return defineMiddleware({
    name: Symbol(name),
    schema: { reviewInput: schema },
    handlers: {
      review(ctx, next) {
        // Fields are read-only data properties; the input stays extensible.
        expectReadOnly(ctx.input)
        expect(Object.isExtensible(ctx.input)).toBe(true)
        reads.push([name, ctx.input])
        next()
      },
      nextInterval(ctx, next) {
        expectReadOnly(ctx.input)
        reads.push([`${name}:interval`, ctx.input])
        next()
        const { history } = ctx.input as { readonly history?: unknown }
        if (Array.isArray(history)) {
          ctx.scheduledDays = ctx.scheduledDays! + history.length
        }
      },
    },
  })
}

/** Returns the number of entries under the same `history` key. */
const historyCountSchema = defineSchema<
  HistoryReviewInput,
  { history: number }
>((value) => {
  const history = isObject(value) ? value.history : undefined
  return Array.isArray(history)
    ? { value: { history: history.length } }
    : { issues: [{ message: 'Expected review history' }] }
})

/** SM-2 that lowers the ease factor by the parsed number of entries. */
const countCore = defineScheduler({
  model: defineModel({
    ...SM2Model,
    schema: { ...SM2Model.schema, reviewInput: historyCountSchema },
    create(ctx) {
      const core = SM2Model.create(ctx)
      return {
        ...core,
        step(input) {
          const state = core.step(input)
          const easeFactor = state.easeFactor - input.reviewInput.history
          return { ...state, easeFactor }
        },
      }
    },
  }),
  chrono: dateChrono,
}).create({ config: sm2Config })

type OptionalCount = { readonly history?: number }

/** Declares `history` as an optional count and leaves it out. */
const omittedCountSchema = defineSchema<HistoryReviewInput, OptionalCount>(
  () => ({ value: {} })
)

/** Declares `history` as an optional count and returns it as `undefined`. */
const undefinedCountSchema = defineSchema<HistoryReviewInput, OptionalCount>(
  () => ({ value: { history: undefined } })
)

const hintSchema = defineSchema<{ readonly hint?: number }>((value) => {
  const hint = isObject(value) ? value.hint : undefined
  if (hint === undefined) return { value: {} }
  return isFiniteNumber(hint)
    ? { value: { hint } }
    : { issues: [{ message: 'Expected finite hint' }] }
})

/** Reads `history` when given and defaults it to no entries. */
const optionalList = createReader(
  'optional-list',
  [],
  defineSchema<{ readonly history?: ReviewHistory }, HistoryReviewInput>(
    (value) =>
      isObject(value) && value.history === undefined
        ? { value: { history: [] } }
        : historyReviewInputSchema['~standard'].validate(value)
  )
)
const list = createReader('list', [], historyReviewInputSchema)
const count = createReader('count', [], historyCountSchema)
const omitted = createReader('omitted', [], omittedCountSchema)
const cleared = createReader('cleared', [], undefinedCountSchema)
const hint = createReader('hint', [], hintSchema)
const probe = createReader('probe')
const optionalAndHint = base.use(optionalList, hint)
const modelAndHint = withHistoryModel.use(hint)

/** Steps every grade of the review, as monotonic intervals do. */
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

type HandlerInput<MW extends AnyMiddleware> = Parameters<
  NonNullable<NonNullable<MW['handlers']>['review']>
>[0]['input']

type InputKeys<Core extends AnySchedulerCore> = {
  review: keyof Parameters<Core['review']>[0]
  preview: keyof Parameters<Core['preview']>[0]
  forward: keyof Parameters<Core['forward']>[0]['history'][number]
  nextInterval: keyof Parameters<Core['nextInterval']>[2]
}

describe('review input shared by the model and middleware', () => {
  it('intersects inputs across envs and keeps unions within each schema', () => {
    type Plain = SchedulerEnvFor<typeof SM2Model, typeof dateChrono, []>
    type WithInput<T extends object> = Plain & {
      readonly reviewInput: SRSSchema<{ input: T; output: T }>
    }
    type Review<Env extends BlankSchedulerEnv> = Parameters<
      ReturnType<SchedulerCreate<Env>>['review']
    >[0]
    type Boost = { readonly boost: number }
    type HistoryEnv = WithInput<HistoryReviewInput>
    type BoostEnv = WithInput<Boost>
    expectTypeOf<Review<Plain | HistoryEnv>>().toEqualTypeOf<
      Review<HistoryEnv>
    >()
    expectTypeOf<Review<HistoryEnv | BoostEnv>>().toEqualTypeOf<
      Review<WithInput<HistoryReviewInput & Boost>>
    >()
    expectTypeOf<Review<WithInput<HistoryReviewInput | Boost>>>().toEqualTypeOf<
      Review<HistoryEnv> | Review<BoostEnv>
    >()

    // The same holds from `defineScheduler`, where a model may read nothing and
    // the inputs of one schema may share no key.
    const either = createReader(
      'either',
      [],
      defineSchema<HistoryReviewInput | Boost>(() => ({ issues: [] }))
    )
    type EnvOf<
      M extends typeof SM2Model | typeof SM2SixGradeHistoryModel,
      MWs extends readonly AnyMiddleware[],
    > = SchedulerEnvFor<M, typeof dateChrono, MWs>
    expectTypeOf<
      Review<EnvOf<typeof SM2Model | typeof SM2SixGradeHistoryModel, []>>
    >().toExtend<HistoryReviewInput>()
    expectTypeOf<
      Review<
        SchedulerEnvFor<
          AnyModel | typeof SM2SixGradeHistoryModel,
          typeof dateChrono,
          []
        >
      >
    >().toExtend<HistoryReviewInput>()
    expectTypeOf<Review<EnvOf<typeof SM2Model, [typeof either]>>>().toExtend<
      HistoryReviewInput | Boost
    >()
    expectTypeOf<HandlerInput<typeof either>>().toExtend<
      HistoryReviewInput | Boost
    >()
  })

  it('keeps the input of a plain Standard Schema with a wide output', () => {
    /** The history schema, typed as a plain Standard Schema. */
    const defineWith = <Input, Output extends object>() =>
      defineScheduler({
        model: defineModel({
          ...SM2Model,
          schema: {
            ...SM2Model.schema,
            reviewInput: historyReviewInputSchema as StandardSchemaV1<
              unknown,
              object
            > as StandardSchemaV1<Input, Output>,
          },
        }),
        chrono: dateChrono,
      })
    const wide = defineWith<HistoryReviewInput, object>()
    const core = wide.create({ config: sm2Config })
    const good = { card: core.newCard({ now }), grade: Rating.Good, now }
    expect(core.review({ ...good, history })).toEqual(plain.review(good))
    // @ts-expect-error history is required
    expect(() => core.review(good)).toThrow('Expected review history')
    type AnyRecord = Record<string, unknown>
    const record = defineWith<AnyRecord, AnyRecord>()
    expectTypeOf<
      SchedulerReviewInputOf<typeof record>
    >().toEqualTypeOf<AnyRecord>()
    // An `any` input whose output has known fields still counts as declared.
    // biome-ignore lint/suspicious/noExplicitAny: the case under test
    const anyInput = defineWith<any, HistoryReviewInput>()
    expectTypeOf<SchedulerReviewInputOf<typeof anyInput>>().toBeAny()
  })

  it('reads it in every call, parsed once, validated first, never stored', () => {
    const reads: Read[] = []
    const core = withHistoryModel
      .use(
        createReader('list', reads, historyReviewInputSchema),
        stepAllGradesMiddleware
      )
      .create({ config: sixGradeConfig })
    const step = vi.spyOn(core.model, 'step')
    const steps = () => step.mock.calls.map(([input]) => input)
    expectTypeOf<{
      grade: Parameters<typeof core.review>[0]['grade']
      history: Parameters<typeof core.review>[0]['history']
      step: Parameters<typeof core.model.step>[0]['reviewInput']
      forward: Parameters<
        typeof core.model.forward
      >[0]['history'][number]['reviewInput']
      schema: typeof SM2SixGradeHistoryModel.schema.reviewInput
      list: HandlerInput<typeof list>['history']
      count: Pick<HandlerInput<typeof count>, 'history'>
      countReview: Parameters<typeof countCore.review>[0]['history']
      countStep: Parameters<typeof countCore.model.step>[0]['reviewInput']
      omitted: HandlerInput<typeof omitted>['history']
      hint: HandlerInput<typeof hint>['hint']
      none: keyof HandlerInput<typeof probe>
    }>().toEqualTypeOf<{
      grade: SM2SixGrade
      history: ReviewHistory
      step: Readonly<HistoryReviewInput>
      forward: Readonly<HistoryReviewInput>
      schema: typeof historyReviewInputSchema | undefined
      list: ReviewHistory
      // Callers pass the list; the model and handlers read the count.
      count: { readonly history: number }
      countReview: ReviewHistory
      countStep: { readonly history: number }
      omitted: number | undefined
      hint: number | undefined
      none: 'card' | 'grade' | 'desiredRetention' | 'now'
    }>()
    const card = core.newCard({ now })
    const result = core.review({ card, grade: 4, now, history })
    const reviewed = plainSixGrade.review({ card, grade: 4, now })

    // The reviewed grade, then the others stepped with the same history.
    expect(steps().map((input) => input.rating)).toEqual([4, 0, 1, 2, 3, 5])
    expect(steps()[0].reviewInput).toEqual({ history })
    expect(new Set(steps().map((input) => input.reviewInput)).size).toBe(1)
    expect(steps()[0].reviewInput.history).toBe(history)
    expect(valuesOf(reads, 'history')).toEqual([
      ['list', history],
      ['list:interval', history],
    ])
    expect(valuesOf(reads, 'history')[0][1]).toBe(history)
    // The model lowers the ease factor per lapse; the middleware adds days.
    expect(result.card.easeFactor).toBeCloseTo(
      reviewed.card.easeFactor - HISTORY_LAPSE_PENALTY
    )
    expect(daysAfter(result.card.dueAt)).toBe(
      daysAfter(reviewed.card.dueAt) + history.length
    )
    expect(result.card).not.toHaveProperty('history')
    expect(result.revlog).not.toHaveProperty('history')
    expect(core.rollback(result)).toEqual(card)
    const good = { card: plain.newCard({ now }), grade: Rating.Good, now }
    expect(countCore.review({ ...good, history }).card.easeFactor).toBe(
      plain.review(good).card.easeFactor - history.length
    )

    step.mockClear()
    const validate = vi.spyOn(historyReviewInputSchema['~standard'], 'validate')
    try {
      const preview = core.preview({ card, now, history })
      // One shared schema runs once, before any grade is consumed.
      expect(validate).toHaveBeenCalledTimes(1)
      const items = Array.from(preview)
      expect(validate).toHaveBeenCalledTimes(1)
      expect(items.map((item) => item.grade)).toEqual([0, 1, 2, 3, 4, 5])
      expect(items.every((item) => !('history' in item.card))).toBe(true)
    } finally {
      validate.mockRestore()
    }
    expect(new Set(steps().map((input) => input.reviewInput)).size).toBe(1)
    expectReadOnly(steps()[0].reviewInput)

    step.mockClear()
    const context = { card, grade: 4, elapsedDays: 0, history } as const
    expect(core.nextInterval(result.card, 0.9, context)).toBe(
      daysAfter(result.card.dueAt)
    )
    // Grade 4 reuses the given state; the others step with the same history.
    expect(steps().map((input) => input.rating)).toEqual([0, 1, 2, 3, 5])
    expect(
      steps().every((input) => input.reviewInput.history === history)
    ).toBe(true)
    expect(valuesOf(reads, 'history').at(-1)).toEqual([
      'list:interval',
      history,
    ])

    step.mockClear()
    const withoutHistory = { card, grade: 4, elapsedDays: 0 } as const
    const invalidCalls = [
      // @ts-expect-error history is required
      () => core.review({ card, grade: 4, now }),
      () => core.review({ card, grade: 4, now, history: 'x' as never }),
      // @ts-expect-error a preview validates eagerly
      () => core.preview({ card, now }),
      // @ts-expect-error and so does a standalone interval query
      () => core.nextInterval(result.card, 0.9, withoutHistory),
      // Every forward item is validated before the first one runs.
      () =>
        core.forward({
          history: [
            { rating: 4, reviewTime: dayAfter(0), history: [] },
            { rating: 4, reviewTime: dayAfter(1), history: 'x' as never },
          ],
        }),
    ]
    for (const call of invalidCalls) {
      expect(call).toThrow(SRSSchemaError)
      expect(call).toThrow('Expected review history')
    }
    expect(step).not.toHaveBeenCalled()

    // model.forward steps each item with that item's own review input.
    const [first, second] = core.model.forward({
      history: [
        { rating: 4, deltaT: 0, reviewInput: { history: [] } },
        { rating: 4, deltaT: 1, reviewInput: { history } },
      ],
    })
    const plainStates = plainSixGrade.model.forward({
      history: [
        { rating: 4, deltaT: 0 },
        { rating: 4, deltaT: 1 },
      ],
    })
    expect(first).toEqual(plainStates[0])
    expect(second.easeFactor).toBeCloseTo(
      plainStates[1].easeFactor - HISTORY_LAPSE_PENALTY
    )
    expect(() =>
      // @ts-expect-error reviewInput is required by this model
      core.model.step({ memoryState: null, rating: 4, elapsedDays: 0 })
    ).toThrow(TypeError)
  })
})

describe('several review input schemas', () => {
  it('gives the model and each handler its own output, per call and item', () => {
    const reads: Read[] = []
    const scheduler = withHistoryModel.use(
      createReader('list', reads, historyReviewInputSchema),
      createReader('count', reads, historyCountSchema),
      createReader('omitted', reads, omittedCountSchema),
      createReader('cleared', reads, undefinedCountSchema),
      createReader('hint', reads, hintSchema),
      createReader('probe', reads)
    )
    // The cleared count registered last returns `undefined` for `history`.
    const parsed = scheduler.schema.reviewInput.parse({ history, hint: 1 })
    expectTypeOf(parsed.history).toEqualTypeOf<number | undefined>()
    expect(parsed).toStrictEqual({ history: undefined, hint: 1 })
    expect(scheduler.schema.reviewInput.safeParse(1)).toEqual({
      success: false,
      issues: [{ message: 'Expected review input object' }],
    })

    const core = scheduler.create({ config: sixGradeConfig })
    const step = vi.spyOn(core.model, 'step')
    const card = core.newCard({ now })
    const validate = vi.spyOn(historyReviewInputSchema['~standard'], 'validate')
    let result: ReturnType<typeof core.review>
    try {
      result = core.review({ card, grade: 4, now, history, hint: 1 })
      // The model and list share one schema, parsed once.
      expect(validate).toHaveBeenCalledTimes(1)
    } finally {
      validate.mockRestore()
    }
    expect(step.mock.calls.map(([input]) => input.reviewInput)).toEqual([
      { history },
    ])
    expectReadOnly(step.mock.calls[0][0].reviewInput)
    // Each handler reads its own output: a left-out key stays absent, other
    // schemas' fields stay out, and a handler without a schema reads the
    // merged fields.
    const reviewReads = [
      ['list', history],
      ['list:interval', history],
      ['count', 2],
      ['count:interval', 2],
      ['omitted', '-'],
      ['omitted:interval', '-'],
      ['cleared', undefined],
      ['cleared:interval', undefined],
      ['hint', '-'],
      ['hint:interval', '-'],
      ['probe', undefined],
      ['probe:interval', undefined],
    ]
    expect(valuesOf(reads, 'history')).toEqual(reviewReads)
    expect(valuesOf(reads, 'hint').filter(([, value]) => value === 1)).toEqual([
      ['hint', 1],
      ['hint:interval', 1],
      ['probe', 1],
      ['probe:interval', 1],
    ])
    expect(() =>
      core.review({ card, grade: 4, now, history, hint: Number.NaN })
    ).toThrow('Expected finite hint')

    reads.length = 0
    const context = {
      card,
      grade: 4,
      elapsedDays: 0,
      history,
      hint: 2,
    } as const
    // The list writes the shared interval from its own view of `ctx`.
    expect(core.nextInterval(result.card, 0.9, context)).toBe(
      plainSixGrade.nextInterval(result.card, 0.9, context) + history.length
    )
    const intervalInput = { card, grade: 4, desiredRetention: 0.9 }
    expect(reads.map(([, input]) => input)).toStrictEqual([
      { ...intervalInput, history },
      { ...intervalInput, history: 2 },
      intervalInput,
      { ...intervalInput, history: undefined },
      { ...intervalInput, hint: 2 },
      { ...intervalInput, history: undefined, hint: 2 },
    ])
    expect(reads.every(([, input]) => Object.isFrozen(input))).toBe(true)

    step.mockClear()
    reads.length = 0
    const histories: ReviewHistory[] = [[], [{ rating: 4, elapsedDays: 1 }]]
    const items = [
      { rating: 4, reviewTime: dayAfter(0), history: histories[0] },
      { rating: 1, reviewTime: dayAfter(3), history: histories[1] },
    ] as const
    const results = core.forward({ history: items })
    expect(step.mock.calls.map(([input]) => input.reviewInput.history)).toEqual(
      histories
    )
    expect(
      valuesOf(reads, 'history').filter(([handler]) =>
        ['list', 'count'].includes(String(handler))
      )
    ).toEqual([
      ['list', histories[0]],
      ['count', 0],
      ['list', histories[1]],
      ['count', 1],
    ])
    let next = card
    for (const [index, item] of items.entries()) {
      const reviewedItem = core.review({
        card: next,
        grade: item.rating,
        now: item.reviewTime,
        history: item.history,
      })
      expect(results[index]).toEqual(reviewedItem)
      next = reviewedItem.card
    }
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
      const shadow = defineSchema<object>(() => ({ value: { [key]: 1 } }))
      const core = base
        .use(createReader(key, [], shadow))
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
})

describe('review input registration order', () => {
  const total = createReader(
    'total',
    [],
    defineSchema<{ readonly history: number }>((value) =>
      isObject(value) && isFiniteNumber(value.history)
        ? { value: { history: value.history } }
        : { issues: [{ message: 'Expected history total' }] }
    )
  )
  const countFirst: readonly (typeof list | typeof count)[] = [count, list]
  type ListOrCount = ReviewHistory | number | undefined
  /** The merged `history` a scheduler's review input schema returns. */
  const mergedHistory = <
    S extends {
      readonly schema: {
        readonly reviewInput: {
          parse(value: unknown): { readonly history?: unknown }
        }
      }
    },
  >(
    scheduler: S
  ): ReturnType<S['schema']['reviewInput']['parse']>['history'] =>
    scheduler.schema.reviewInput.parse({ history }).history as never

  it('requires a key any schema requires and intersects shared ones', () => {
    const chained = base.use(list).use(optionalList)
    const grouped = base.use(optionalList, list)
    const conflict = base.use(list).use(total)
    const spread = base.use(...countFirst)
    type Required = { readonly history: ReviewHistory }
    expectTypeOf<{
      chained: SchedulerReviewInputOf<typeof chained>
      grouped: SchedulerReviewInputOf<typeof grouped>
      modelFirst: SchemaInput<
        SchedulerEnvFor<
          typeof SM2SixGradeHistoryModel,
          typeof dateChrono,
          readonly [typeof optionalList]
        >['reviewInput']
      >
      spread: SchedulerReviewInputOf<typeof spread>
      conflict: SchedulerReviewInputOf<typeof conflict>
      modelAndHint: SchedulerReviewInputOf<typeof modelAndHint>
      optional: SchedulerReviewInputOf<typeof optionalAndHint>
      modelFirstOutput: SchemaOutput<
        SchedulerEnvFor<
          typeof SM2SixGradeHistoryModel,
          typeof dateChrono,
          readonly [typeof count, typeof omitted]
        >['reviewInput']
      >
    }>().toEqualTypeOf<{
      chained: Required
      grouped: Required
      modelFirst: Required
      spread: Required
      conflict: { readonly history: ReviewHistory & number }
      modelAndHint: { readonly history: ReviewHistory; readonly hint?: number }
      optional: { readonly history?: ReviewHistory; readonly hint?: number }
      modelFirstOutput: { history: number | undefined }
    }>()

    const card = plain.newCard({ now })
    const chainedCore = chained.create({ config: sm2Config })
    expect(() =>
      // @ts-expect-error the list schema rejects an undefined history
      chainedCore.review({ card, grade: Rating.Good, now, history: undefined })
    ).toThrow('Expected review history')
    const conflictCore = conflict.create({ config: sm2Config })
    expect(() =>
      // @ts-expect-error a list is not a total
      conflictCore.review({ card, grade: Rating.Good, now, history })
    ).toThrow('Expected history total')
    expect(() =>
      // @ts-expect-error and a total is not a list
      conflictCore.review({ card, grade: Rating.Good, now, history: 2 })
    ).toThrow('Expected review history')
  })

  it('merges outputs in order, a reused schema at its last registration', () => {
    const outputs = {
      // A later required key replaces an earlier one.
      listThenCount: mergedHistory(base.use(list).use(count)),
      countThenList: mergedHistory(base.use(count, list)),
      omittedThenList: mergedHistory(base.use(omitted, list)),
      reused: mergedHistory(base.use(list).use(count).use(list)),
      modelThenCount: mergedHistory(withHistoryModel.use(list, count)),
      // A later optional key may be left out, keeping the earlier value.
      listThenOmitted: mergedHistory(base.use(list).use(omitted)),
      listAndOmitted: mergedHistory(base.use(list, omitted)),
      modelThenOmitted: mergedHistory(withHistoryModel.use(omitted)),
      countThenOmitted: mergedHistory(withHistoryModel.use(count, omitted)),
      // An explicit `undefined` replaces it instead.
      listAndCleared: mergedHistory(base.use(list, cleared)),
      // An array of unknown order and length may leave any key out.
      spread: mergedHistory(base.use(...countFirst)),
      listThenSpread: mergedHistory(base.use(list).use(...countFirst)),
      modelThenSpread: mergedHistory(withHistoryModel.use(...countFirst)),
    }
    expectTypeOf(outputs).toEqualTypeOf<{
      listThenCount: number
      countThenList: ReviewHistory
      omittedThenList: ReviewHistory
      reused: ReviewHistory
      modelThenCount: number
      listThenOmitted: ListOrCount
      listAndOmitted: ListOrCount
      modelThenOmitted: ListOrCount
      countThenOmitted: number | undefined
      listAndCleared: ListOrCount
      spread: ListOrCount
      listThenSpread: ListOrCount
      modelThenSpread: ListOrCount
    }>()
    expect(outputs).toStrictEqual({
      listThenCount: history.length,
      countThenList: history,
      omittedThenList: history,
      reused: history,
      modelThenCount: history.length,
      listThenOmitted: history,
      listAndOmitted: history,
      modelThenOmitted: history,
      countThenOmitted: history.length,
      listAndCleared: undefined,
      spread: history,
      listThenSpread: history,
      modelThenSpread: history,
    })
  })
})

describe('without review input', () => {
  it('keeps inputs and steps unchanged, and old models free of fields', () => {
    const step = vi.spyOn(plain.model, 'step')
    type PlainKeys = {
      review: 'card' | 'grade' | 'now'
      preview: 'card' | 'now'
      forward: 'rating' | 'reviewTime'
      nextInterval: 'card' | 'grade' | 'elapsedDays'
    }
    expectTypeOf<InputKeys<typeof plain>>().toEqualTypeOf<PlainKeys>()
    expectTypeOf<
      Extract<
        keyof SchedulerEnvFor<AnyModel, typeof dateChrono, []>,
        'reviewInput'
      >
    >().toEqualTypeOf<never>()
    expectTypeOf<Parameters<ModelCore['step']>[0]>().toEqualTypeOf<
      ModelStepInput<object>
    >()
    // Calls through a core of unknown env stay checked, `ctx.instance` included.
    expectTypeOf<
      InputKeys<AnySchedulerCore | ReviewMiddlewareContext['instance']>
    >().toEqualTypeOf<PlainKeys>()
    expectTypeOf<{
      step: Parameters<typeof plain.model.step>[0]
      anyStep: keyof Parameters<AnyModelCore['step']>[0]
      anyForward: keyof Parameters<
        AnyModelCore['forward']
      >[0]['history'][number]
    }>().toEqualTypeOf<{
      step: ModelStepInput<SM2State>
      anyStep: keyof ModelStepInput<SM2State> | 'reviewInput'
      anyForward: 'rating' | 'deltaT' | 'reviewInput'
    }>()
    expect(base.schema.reviewInput).toBeUndefined()
    const card = plain.newCard({ now })
    const reviewed = plain.review({ card, grade: Rating.Good, now })
    Array.from(plain.preview({ card, now }))
    expect(step).toHaveBeenCalledTimes(5)

    // Middleware-only fields reach their handlers, not the old model; when
    // every schema allows them, defaults apply and calls match the plain core.
    const reads: Read[] = []
    const optional = base
      .use(optionalList, createReader('hint', reads, hintSchema))
      .create({ config: sm2Config })
    const oldStep = vi.spyOn(optional.model, 'step')
    const defaulted = optionalAndHint.schema.reviewInput.parse({})
    expectTypeOf(defaulted.history).toEqualTypeOf<ReviewHistory>()
    expect(defaulted).toEqual({ history: [] })
    expect(optional.review({ card, grade: Rating.Good, now, hint: 3 })).toEqual(
      reviewed
    )
    expect(Array.from(optional.preview({ card, now }))).toEqual(
      Array.from(plain.preview({ card, now }))
    )
    const items = [
      { rating: Rating.Good, reviewTime: dayAfter(0), hint: 1 },
      { rating: Rating.Again, reviewTime: dayAfter(2) },
    ] as const
    expect(optional.forward({ history: items })).toEqual(
      plain.forward({ history: items })
    )
    const context = { card, grade: Rating.Good, elapsedDays: 0 }
    expect(optional.nextInterval(reviewed.card, 0.9, context)).toBe(
      plain.nextInterval(reviewed.card, 0.9, context)
    )
    // Both handlers read each review, preview grade, forward item and query.
    const hints = [3, '-', '-', '-', '-', 1, '-']
    expect(valuesOf(reads, 'hint').map(([, value]) => value)).toEqual([
      ...hints.flatMap((value) => [value, value]),
      '-',
    ])
    const stepInputs = [...step.mock.calls, ...oldStep.mock.calls]
    expect(stepInputs.every(([input]) => !('reviewInput' in input))).toBe(true)
    step.mockRestore()
  })
})
