import {
  type AnyModel,
  type AnyModelCore,
  type AnySchedulerCore,
  type BlankSchedulerCoreEnv,
  defineSchema,
  type ForwardItem,
  isFiniteNumber,
  isObject,
  type ModelReviewInput,
  type SchedulerCore,
  type SchedulerDefinition,
  type SchedulerReviewInputOf,
} from '@open-spaced-repetition/srs-kit'
import {
  dateChrono,
  defineChrono,
  defineMiddleware,
  defineModel,
  defineScheduler,
  Rating,
} from 'ts-fsrs'
import { FSRS6_DEFAULT_WEIGHTS, FSRS6Model } from 'ts-fsrs/models/fsrs-6'
import { Reschedule } from 'ts-fsrs/reschedule'
import { describe, expect, expectTypeOf, it } from 'vitest'

/** Prior reviews of the same user, supplied by the application. */
type ReviewHistory = readonly { readonly rating: number }[]
type HistoryInput = { readonly history: ReviewHistory }

/** Each prior Good or Easy in a review's history adds a day of stability. */
const passesIn = (history: ReviewHistory) =>
  history.filter((entry) => entry.rating >= Rating.Good).length

/** Parses a history to its passes, keeping every object it returned. */
const parsedPasses: { passes: number }[] = []
const historySchema = defineSchema<HistoryInput, { passes: number }>(
  (value) => {
    if (!isObject(value) || !Array.isArray(value.history)) {
      return { issues: [{ message: 'Expected review history' }] }
    }
    const parsed = { passes: passesIn(value.history) }
    parsedPasses.push(parsed)
    return { value: parsed }
  }
)

/** FSRS-6 whose stability is the rating plus the passes in its history. */
const historyModel = defineModel({
  name: 'history',
  schema: { ...FSRS6Model.schema, reviewInput: historySchema },
  defaultValue: FSRS6Model.defaultValue,
  create(ctx) {
    const core = FSRS6Model.create(ctx)
    const step = (
      input: Parameters<typeof core.step>[0] &
        ModelReviewInput<{ passes: number }>
    ) => {
      expect(Object.isFrozen(input.reviewInput)).toBe(true)
      return {
        ...core.step(input),
        stability: input.rating + input.reviewInput.passes,
      }
    }
    return {
      ...core,
      step,
      forward: ({ history }) =>
        history.map((review) =>
          step({
            memoryState: null,
            rating: review.rating,
            elapsedDays: review.deltaT,
            reviewInput: review.reviewInput,
          })
        ),
    }
  },
})

/** Requires a `hint` that only this middleware reads, recording each one. */
function createHintMiddleware(hints: number[] = []) {
  return defineMiddleware({
    name: Symbol('hint'),
    schema: {
      reviewInput: defineSchema<{ readonly hint: number }>((value) =>
        isObject(value) && isFiniteNumber(value.hint)
          ? { value: { hint: value.hint } }
          : { issues: [{ message: 'Expected hint' }] }
      ),
    },
    handlers: {
      review(ctx, next) {
        hints.push(ctx.input.hint)
        next()
      },
    },
  })
}

const config = {
  weights: FSRS6_DEFAULT_WEIGHTS,
  enableShortTerm: true,
  numRelearningSteps: 1,
}
const now = new Date('2026-01-01T00:00:00Z')
const dayAfter = (days: number) => new Date(now.getTime() + days * 86_400_000)
const history: ReviewHistory = [{ rating: Rating.Good }, { rating: 1 }]

describe('Reschedule review input', () => {
  const hints: number[] = []
  const core = defineScheduler({ model: historyModel, chrono: dateChrono })
    .use(createHintMiddleware(hints))
    .create({ config })
  const reschedule = new Reschedule(core)
  // Review times parse to new dates, so each review is copied.
  const cloningChrono = defineChrono({
    ...dateChrono,
    schema: {
      ...dateChrono.schema,
      time: defineSchema<Date>((value) =>
        value instanceof Date
          ? { value: new Date(value.getTime()) }
          : { issues: [{ message: 'Expected Date' }] }
      ),
    },
  })
  const middlewareOnly = defineScheduler({
    model: FSRS6Model,
    chrono: cloningChrono,
  })
    .use(createHintMiddleware(hints))
    .create({ config })
  const historyOnly = defineScheduler({
    model: historyModel,
    chrono: dateChrono,
  }).create({ config })

  it('passes each review its fields; replay reads only the model ones', () => {
    hints.length = 0
    expectTypeOf<
      keyof Parameters<typeof reschedule.reschedule>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime' | 'history' | 'hint'>()
    expectTypeOf<
      Parameters<typeof reschedule.reschedule>[0]['history'][number]['history']
    >().toEqualTypeOf<ReviewHistory>()
    expectTypeOf<
      keyof Parameters<typeof reschedule.replay>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime' | 'history'>()
    // The manual review is skipped before its fields are read.
    const reviews = [
      { rating: Rating.Easy, reviewTime: dayAfter(4), history, hint: 3 },
      {
        rating: Rating.Manual,
        reviewTime: dayAfter(2),
        history: 'x' as never,
        hint: 2,
      },
      { rating: Rating.Good, reviewTime: dayAfter(0), history: [], hint: 1 },
    ] as const

    const { results } = reschedule.reschedule({ history: reviews })
    expect(hints).toEqual([1, 3])
    expect(results).toEqual(core.forward({ history: [reviews[2], reviews[0]] }))
    const stabilities = [Rating.Good, Rating.Easy + passesIn(history)]
    expect(results.map((result) => result.card.stability)).toEqual(stabilities)
    // Replay runs no middleware, so its reviews need no hint.
    const replayed = reschedule.replay({
      history: reviews.map(({ rating, reviewTime, history }) => ({
        rating,
        reviewTime,
        history,
      })),
    })
    expect(replayed.memoryStates.map((state) => state.stability)).toEqual(
      stabilities
    )
    // The model reads frozen copies, not the objects its schema returned.
    expect(parsedPasses.some((parsed) => Object.isFrozen(parsed))).toBe(false)
  })

  it('validates the fields of every non-manual review', () => {
    const invalid = [
      { rating: Rating.Good, reviewTime: now, history: [], hint: 1 },
      { rating: Rating.Good, reviewTime: dayAfter(1), history: 'x', hint: 1 },
    ] as never
    expect(() => reschedule.reschedule({ history: invalid })).toThrow(
      'Expected review history'
    )
    expect(() => reschedule.replay({ history: invalid })).toThrow(
      'Expected review history'
    )
    const reviews = [{ rating: Rating.Good, reviewTime: now }]
    // @ts-expect-error the model requires history
    expect(() => reschedule.replay({ history: reviews })).toThrow(
      'Expected review history'
    )
    expect(() =>
      reschedule.reschedule({
        // @ts-expect-error the middleware requires hint
        history: reviews.map((review) => ({ ...review, history: [] })),
      })
    ).toThrow('Expected hint')

    // A core picked at run time needs the fields of every core it may be.
    const pick = (withHistory: boolean) =>
      new Reschedule(withHistory ? historyOnly : middlewareOnly)
    const hinted = reviews.map((review) => ({ ...review, hint: 1 }))
    // @ts-expect-error one of the cores requires history
    expect(() => pick(true).reschedule({ history: hinted })).toThrow(
      'Expected review history'
    )
    // @ts-expect-error one of the models requires history
    expect(() => pick(true).replay({ history: hinted })).toThrow(
      'Expected review history'
    )
    pick(true).reschedule({
      history: [{ rating: Rating.Good, reviewTime: now, history: [], hint: 1 }],
    })
    pick(true).replay({
      history: [{ rating: Rating.Good, reviewTime: now, history: [] }],
    })

    // The ternary is still a union of both cores, so T alone does not narrow
    // it; the cast picks the core T names.
    const pickBy = <T extends boolean>(withHistory: T) =>
      new Reschedule(
        (withHistory ? historyOnly : middlewareOnly) as T extends true
          ? typeof historyOnly
          : typeof middlewareOnly
      )
    const withHistory = reviews.map((review) => ({ ...review, history: [] }))
    // @ts-expect-error the history core requires history
    expect(() => pickBy(true).reschedule({ history: hinted })).toThrow(
      'Expected review history'
    )
    pickBy(true).reschedule({ history: withHistory })
    pickBy(true).replay({ history: withHistory })
    // @ts-expect-error the history model requires history
    expect(() => pickBy(true).replay({ history: reviews })).toThrow(
      'Expected review history'
    )
    // @ts-expect-error the middleware core requires hint
    expect(() => pickBy(false).reschedule({ history: withHistory })).toThrow(
      'Expected hint'
    )
    pickBy(false).reschedule({ history: hinted })
    pickBy(false).replay({ history: reviews })
    const flag = Math.random() > 2
    // @ts-expect-error one of the cores requires hint
    expect(() => pickBy(flag).reschedule({ history: withHistory })).toThrow(
      'Expected hint'
    )
    // @ts-expect-error one of the cores requires history
    pickBy(flag).reschedule({ history: hinted })
    pickBy(flag).reschedule({
      history: [{ rating: Rating.Good, reviewTime: now, history: [], hint: 1 }],
    })
  })

  it('types items from the schemas each path reads', () => {
    hints.length = 0
    const plain = new Reschedule(
      defineScheduler({ model: FSRS6Model, chrono: dateChrono }).create({
        config,
      })
    )
    const hinted = new Reschedule(middlewareOnly)
    const either = new Reschedule(
      defineScheduler({
        model: historyModel as typeof FSRS6Model | typeof historyModel,
        chrono: dateChrono,
      }).create({ config })
    )
    expectTypeOf<
      keyof Parameters<typeof plain.reschedule>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime'>()
    expectTypeOf<
      keyof Parameters<typeof plain.replay>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime'>()
    expectTypeOf<
      keyof Parameters<typeof hinted.replay>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime'>()
    expectTypeOf<
      Parameters<typeof hinted.reschedule>[0]['history'][number]['hint']
    >().toEqualTypeOf<number>()
    expectTypeOf<
      keyof Parameters<typeof either.replay>[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime' | 'history'>()
    const hintModel = defineModel({
      ...FSRS6Model,
      schema: {
        ...FSRS6Model.schema,
        reviewInput: defineSchema<{ readonly hint: number }>(() => ({
          issues: [],
        })),
      },
    })
    const both = defineScheduler({
      model: historyModel as typeof historyModel | typeof hintModel,
      chrono: dateChrono,
    }).create({ config })
    expectTypeOf<
      Parameters<Reschedule<typeof both>['replay']>[0]['history'][number]
    >().toExtend<HistoryInput & { readonly hint: number }>()
    // A model's own union input stays a union: either member replays.
    const eitherInputModel = defineModel({
      ...FSRS6Model,
      schema: {
        ...FSRS6Model.schema,
        reviewInput: defineSchema<{ readonly hint: number } | HistoryInput>(
          () => ({ issues: [] })
        ),
      },
    })
    const eitherInput = defineScheduler({
      model: eitherInputModel,
      chrono: dateChrono,
    }).create({ config })
    expectTypeOf<ForwardItem<Date> & { readonly hint: number }>().toExtend<
      Parameters<Reschedule<typeof eitherInput>['replay']>[0]['history'][number]
    >()
    // Functions generic over the env still replay plain reviews.
    const replayWith = <Env extends BlankSchedulerCoreEnv>(
      core: SchedulerCore<Env>,
      history: readonly ForwardItem<Env['chrono']>[]
    ) => new Reschedule(core).replay({ history })
    expectTypeOf(replayWith).toBeFunction()

    type OptionalCore = SchedulerCore<
      BlankSchedulerCoreEnv & {
        readonly reviewInput: { readonly hint?: number }
      }
    >
    expectTypeOf<
      keyof Parameters<
        Reschedule<OptionalCore>['reschedule']
      >[0]['history'][number]
    >().toEqualTypeOf<'rating' | 'reviewTime' | 'hint'>()
    type RecordCore = SchedulerCore<
      BlankSchedulerCoreEnv & {
        readonly reviewInput: Readonly<Record<string, unknown>>
      }
    >
    expectTypeOf<
      keyof Parameters<
        Reschedule<RecordCore>['reschedule']
      >[0]['history'][number]
    >().toEqualTypeOf<string | number>()
    type Either = { readonly hint: number } | HistoryInput
    type EitherCore = SchedulerCore<
      BlankSchedulerCoreEnv & { readonly reviewInput: Either }
    >
    expectTypeOf<
      Parameters<Reschedule<EitherCore>['reschedule']>[0]['history'][number]
    >().toExtend<Either>()
    expectTypeOf<ForwardItem<Date> & { readonly hint: number }>().toExtend<
      Parameters<
        Reschedule<EitherCore | typeof middlewareOnly>['reschedule']
      >[0]['history'][number]
    >()
    // Functions generic over the env still build plain reviews themselves.
    const rescheduleWith = <Env extends BlankSchedulerCoreEnv>(
      core: SchedulerCore<Env>,
      history: readonly ForwardItem<Env['chrono']>[]
    ) => new Reschedule(core).reschedule({ history })

    const reviews = [
      { rating: Rating.Good, reviewTime: dayAfter(3), hint: 3 },
      { rating: Rating.Hard, reviewTime: dayAfter(0), hint: 1 },
    ]
    const { results } = hinted.reschedule({ history: reviews })
    expect(hints).toEqual([1, 3])
    expect(reviews[0]).toEqual({
      rating: Rating.Good,
      reviewTime: dayAfter(3),
      hint: 3,
    })
    expect(results).toEqual(rescheduleWith(plain.scheduler, reviews).results)
    expect(results.every((result) => !('hint' in result.card))).toBe(true)
    expect(hinted.replay({ history: reviews })).toEqual(
      plain.replay({ history: reviews })
    )
  })

  it('keeps review input across copies of the srs-kit types', () => {
    // ts-fsrs bundles its own copy of the srs-kit declarations, so a core built
    // with the other copy is compared with `AnySchedulerCore` member by member,
    // and strict function types check each parameter.
    type Structural<T> = { readonly [Key in keyof T]: T[Key] }
    expectTypeOf(middlewareOnly).toExtend<Structural<AnySchedulerCore>>()
    expectTypeOf(core).toExtend<Structural<AnySchedulerCore>>()
    expectTypeOf(core.model).toExtend<Structural<AnyModelCore>>()
    expectTypeOf<ReturnType<typeof core.definition.model.create>>().toExtend<
      Structural<ReturnType<AnyModel['create']>>
    >()
    // The definition keeps the model schema that replay reads.
    expectTypeOf(core.definition.model.schema.reviewInput).toEqualTypeOf<
      typeof historySchema | undefined
    >()
    expectTypeOf(middlewareOnly.definition).toEqualTypeOf<SchedulerDefinition>()
    // A model built with the other copy shares no declaration with `Model`.
    const { name, schema, defaultValue, create } = historyModel
    const foreignModel = {
      name,
      schema: { ...schema },
      defaultValue,
      create: (ctx: Parameters<typeof create>[0]) => create(ctx),
    }
    const foreign = defineScheduler({ model: foreignModel, chrono: dateChrono })
    expectTypeOf<
      SchedulerReviewInputOf<typeof foreign>
    >().toEqualTypeOf<HistoryInput>()
    expectTypeOf(foreign.schema.reviewInput.parse).returns.toEqualTypeOf<{
      passes: number
    }>()
    expectTypeOf<
      ReturnType<typeof foreign.create>['definition']
    >().toEqualTypeOf<SchedulerDefinition<typeof foreignModel>>()
  })
})
