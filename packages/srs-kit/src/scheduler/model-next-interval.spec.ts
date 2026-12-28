import { describe, expect, expectTypeOf, it } from 'vitest'
import type { AnyChrono, ChronoTimeBasis } from '@/chrono/chrono.js'
import { defineChrono } from '@/chrono/define-chrono.js'
import { dateChrono } from '@/chrono/presets/date/chrono.js'
import { reviewedDateChrono } from '@/chrono/reviewed-date.test.js'
import { defineMiddleware } from '@/middleware/index.js'
import { schedulerStatsMiddleware } from '@/middleware/stats/index.js'
import type { ModelGradeOf } from '@/model/infer.js'
import {
  type AnyMemoryModel,
  type AnyModel,
  type AnyModelCore,
  defineModel,
  type Model,
} from '@/model/model.js'
import { SM2Model, type SM2State } from '@/model/sm2.test.js'
import { SM2MemoryModel } from '@/model/sm2-memory.test.js'
import {
  SM2_SIX_GRADE_DEFAULT_WEIGHTS,
  type SM2SixGrade,
  SM2SixGradeModel,
  sm2SixGradeScale,
} from '@/model/sm2-six-grade.test.js'
import { type Grade, Rating } from '@/primitives/index.js'
import {
  SRSOperationError,
  type SRSSchema,
  SRSSchemaError,
} from '@/schema/index.js'
import { defineStringFieldSchema } from '@/schema/string-field.test.js'
import { defineScheduler } from './define-scheduler.js'
import type {
  AnyMemorySchedulerCore,
  AnyScheduler,
  AnySchedulerCore,
  BlankSchedulerEnv,
  CustomScheduler,
  SchedulerCreate,
} from './scheduler.js'
import { config } from './scheduler.test.js'

const DAY = 86_400_000
const START = new Date('2026-03-01T08:00:00.000Z')
const HISTORY = [
  Rating.Good,
  Rating.Hard,
  Rating.Easy,
  Rating.Again,
  Rating.Good,
].map((rating, index) => ({
  rating,
  reviewTime: new Date(START.getTime() + index * 1.5 * DAY),
}))

const reviewedConfig = { ...config, fractionalDays: true }
const memory = defineScheduler({
  model: SM2MemoryModel,
  chrono: reviewedDateChrono,
}).use(schedulerStatsMiddleware)
const NEEDED_TO_SCHEDULE =
  'defines no nextInterval, which a chrono with a scheduled time basis needs'

type SM2NextInterval = (
  memoryState: Readonly<SM2State>,
  desiredRetention: number
) => number

/** A usage error: an SRSOperationError that is not a schema error. */
const expectOperationError = (run: () => unknown, message: string) => {
  expect(run).toThrow(SRSOperationError)
  expect(run).not.toThrow(SRSSchemaError)
  expect(run).toThrow(message)
}

/** SM2 whose `create` decides at runtime whether it returns `nextInterval`. */
const createSwitchModel = (solves: boolean) =>
  defineModel({
    name: 'sm2-switch',
    schema: SM2Model.schema,
    defaultValue: SM2Model.defaultValue,
    create(ctx) {
      const { nextInterval, ...core } = SM2Model.create(ctx)
      return { ...core, nextInterval: solves ? nextInterval : undefined }
    },
  })

describe('memory model', () => {
  it('has no nextInterval in its types or at runtime', () => {
    const core = memory.create({ config: reviewedConfig })

    expect('nextInterval' in core).toBe(false)
    expect('nextInterval' in core.model).toBe(false)
    expectTypeOf(core).not.toHaveProperty('nextInterval')
    expectTypeOf(core.model).not.toHaveProperty('nextInterval')
    // @ts-expect-error the scheduler of such a model has no interval query
    expect(core.nextInterval).toBeUndefined()
    // @ts-expect-error neither has its model
    expect(core.model.nextInterval).toBeUndefined()

    // None of them passes for a type that promises nextInterval.
    // @ts-expect-error not an AnyModel
    const model: AnyModel = SM2MemoryModel
    // @ts-expect-error not an AnyModelCore
    const modelCore: AnyModelCore = core.model
    // @ts-expect-error not an AnySchedulerCore
    const scheduler: AnySchedulerCore = core
    expect(model).toBe(SM2MemoryModel)
    expect(modelCore).toBe(core.model)
    expect(scheduler).toBe(core)

    // The memory types take both kinds, the scheduler's own definition too.
    expectTypeOf(SM2MemoryModel).toExtend<AnyMemoryModel>()
    expectTypeOf(SM2Model).toExtend<AnyMemoryModel>()
    expectTypeOf(core).toExtend<AnyMemorySchedulerCore>()
    expectTypeOf(core.definition.model).toEqualTypeOf<AnyMemoryModel>()

    // Required `newCard` options keep neither kind of scheduler out.
    const deck = defineStringFieldSchema({ field: 'deck', message: 'deck' })
    const withDeck = defineMiddleware({
      name: 'test.deck',
      schema: { cardInitInput: deck },
    })
    const memoryDeck = memory.use(withDeck)
    const solvingDeck = defineScheduler({
      model: SM2Model,
      chrono: dateChrono,
    }).use(withDeck)
    expectTypeOf<
      Parameters<ReturnType<typeof memoryDeck.create>['newCard']>[0]
    >().toHaveProperty('deck')
    expectTypeOf<
      ReturnType<typeof memoryDeck.create>
    >().toExtend<AnyMemorySchedulerCore>()
    expectTypeOf<
      ReturnType<typeof solvingDeck.create>
    >().toExtend<AnyMemorySchedulerCore>()
  })

  it('reviews, previews, replays, rolls back and forgets on a reviewed chrono', () => {
    const core = memory.create({ config: reviewedConfig })
    const solving = defineScheduler({
      model: SM2Model,
      chrono: reviewedDateChrono,
    })
      .use(schedulerStatsMiddleware)
      .create({ config: reviewedConfig })
    const results = []
    let card = core.newCard({ now: START })

    for (const { rating: grade, reviewTime: now } of HISTORY) {
      const preview = Array.from(core.preview({ card, now })).find(
        (item) => item.grade === grade
      )
      const result = core.review({ card, grade, now })

      expect(result).toEqual(solving.review({ card, grade, now }))
      expect({ card: preview?.card, revlog: preview?.revlog }).toEqual(result)
      expect(core.rollback(result)).toEqual(card)
      results.push(result)
      card = result.card
    }

    expect(card).toMatchObject({ reps: 5, lapses: 1 })
    expect(core.forward({ history: HISTORY })).toEqual(results)
    expect(core.forget({ card, now: START })).toEqual(
      core.newCard({ now: START })
    )
  })

  it('rejects an interval a middleware asks the candidate for', () => {
    const core = memory
      .use(
        defineMiddleware({
          name: Symbol('test.candidate-interval'),
          handlers: {
            review({ candidate, input }, next) {
              candidate.nextInterval(candidate.step(input.grade), 0.9)
              next()
            },
          },
        })
      )
      .create({ config: reviewedConfig })
    const card = core.newCard({ now: START })

    expectOperationError(
      () => core.review({ card, grade: Rating.Good, now: START }),
      'Model sm2-memory defines no nextInterval, so no interval can be solved'
    )
  })

  it('needs a chrono that declares a reviewed time basis', () => {
    const declare = (timeBasis: ChronoTimeBasis) =>
      defineChrono({
        timeBasis,
        schema: reviewedDateChrono.schema,
        normalize: reviewedDateChrono.normalize,
        defaultValue: reviewedDateChrono.defaultValue,
        create: reviewedDateChrono.create,
      })
    const model = SM2MemoryModel
    const preset = { model, chrono: dateChrono }
    const runtimeOnly = { model, chrono: declare('reviewed') }
    // @ts-expect-error a model without nextInterval needs a reviewed time basis
    const scheduled = defineScheduler(preset)
    // @ts-expect-error a time basis known only at runtime may be scheduled
    const undeclared = defineScheduler(runtimeOnly)

    // Only creating the scheduler builds the model and finds it cannot solve.
    expectOperationError(
      () => scheduled.create({ config }),
      `Model sm2-memory ${NEEDED_TO_SCHEDULE}`
    )
    expect(
      'nextInterval' in undeclared.create({ config: reviewedConfig })
    ).toBe(false)

    const chrono = Math.random() < 2 ? reviewedDateChrono : dateChrono
    const mixed = { model, chrono }
    // @ts-expect-error a chrono that may be scheduled needs nextInterval
    expect(() => defineScheduler(mixed)).not.toThrow()
  })

  it('follows what create returns at runtime', () => {
    const returned = { model: createSwitchModel(true), chrono: dateChrono }
    const omitted = { model: createSwitchModel(false), chrono: dateChrono }
    // The type cannot tell, so it asks for a reviewed time basis either way.
    // @ts-expect-error create may return no nextInterval
    const solving = defineScheduler(returned).create({ config })
    // @ts-expect-error create may return no nextInterval
    const unsolved = defineScheduler(omitted)
    expect('nextInterval' in solving).toBe(true)
    expectOperationError(
      () => unsolved.create({ config }),
      `Model sm2-switch ${NEEDED_TO_SCHEDULE}`
    )

    // A nextInterval that is undefined counts as omitted.
    const reviewed = defineScheduler({
      model: omitted.model,
      chrono: reviewedDateChrono,
    }).create({ config: reviewedConfig })
    expect('nextInterval' in reviewed).toBe(false)
  })

  it('keeps nextInterval for a model that defines it', () => {
    const core = defineScheduler({
      model: SM2Model,
      chrono: reviewedDateChrono,
    }).create({ config: reviewedConfig })
    const { card } = core.review({
      card: core.newCard({ now: START }),
      grade: Rating.Good,
      now: START,
    })
    const days = core.nextInterval(card, 0.9, {
      card,
      grade: Rating.Good,
      elapsedDays: 0,
    })

    expectTypeOf(core).toExtend<AnySchedulerCore>()
    expectTypeOf(core).toExtend<AnyMemorySchedulerCore>()
    expectTypeOf(core.definition.model).toEqualTypeOf<AnyModel>()
    expectTypeOf(core.model.nextInterval).toEqualTypeOf<SM2NextInterval>()
    expectTypeOf(core.nextInterval)
      .parameter(0)
      .toEqualTypeOf<Readonly<SM2State>>()
    expectTypeOf(days).toEqualTypeOf<number>()
    expect(days).toBe(core.model.nextInterval(card, 0.9))
  })

  it('keeps generic wrappers over a model that defines nextInterval', () => {
    function wrap<M extends AnyModel>(model: M) {
      return defineScheduler({ model, chrono: dateChrono })
    }
    function wrapBoth<M extends AnyModel, C extends AnyChrono>(
      model: M,
      chrono: C
    ) {
      return defineScheduler({ model, chrono })
    }
    function query<M extends AnyModel>(
      // biome-ignore lint/suspicious/noExplicitAny: any scheduler env
      definition: CustomScheduler<string, any, M, AnyChrono>
    ) {
      return definition.create({ config }).nextInterval
    }
    function queryCreate<E extends BlankSchedulerEnv, M extends AnyModel>(
      create: SchedulerCreate<E, M>,
      input: Parameters<SchedulerCreate<E, M>>[0]
    ) {
      return create(input).nextInterval
    }
    function modelOf<M extends AnyModel>(
      // biome-ignore lint/suspicious/noExplicitAny: any scheduler env
      definition: CustomScheduler<string, any, M, AnyChrono>
    ): ReturnType<M['create']> {
      return definition.create({ config }).model
    }
    function inferredModel<M extends AnyModel>(
      // biome-ignore lint/suspicious/noExplicitAny: any scheduler env
      definition: CustomScheduler<string, any, M, AnyChrono>
    ) {
      return definition.create({ config }).model
    }
    function wrapEither<M extends AnyMemoryModel>(model: M) {
      return defineScheduler({ model, chrono: reviewedDateChrono })
    }
    // A union of models gives one scheduler, whose query takes either state.
    type OtherState = { readonly stability: number }
    type OtherModel = Model<{
      readonly name: 'other'
      readonly config: typeof SM2Model.schema.config
      readonly memoryState: SRSSchema<{ input: OtherState; output: OtherState }>
      readonly algorithm: null
    }>
    const queryEither = (
      create: SchedulerCreate<BlankSchedulerEnv, typeof SM2Model | OtherModel>,
      state: SM2State | OtherState,
      context: never
    ) => create({ config }).nextInterval(state, 0.9, context)

    const core = wrap(SM2Model).create({ config })
    expectTypeOf(core.nextInterval).returns.toEqualTypeOf<number>()
    expect(
      wrapBoth(SM2Model, dateChrono).create({ config }).nextInterval
    ).toBeTypeOf('function')
    expect(query(wrap(SM2Model))).toBeTypeOf('function')
    expect(queryEither).toBeTypeOf('function')
    // A generic wrapper keeps the model's own core and memory state.
    expectTypeOf(
      modelOf(wrap(SM2Model)).nextInterval
    ).toEqualTypeOf<SM2NextInterval>()
    expectTypeOf(inferredModel(wrap(SM2Model))).toEqualTypeOf<
      ReturnType<typeof SM2Model.create>
    >()
    expectTypeOf(query(wrap(SM2Model)))
      .parameter(0)
      .toEqualTypeOf<Readonly<SM2State>>()
    expect(queryCreate(wrap(SM2Model).create, { config })).toBeTypeOf(
      'function'
    )
    expectTypeOf(
      wrapEither(SM2MemoryModel).create({ config: reviewedConfig })
    ).not.toHaveProperty('nextInterval')
    expectTypeOf<ReturnType<AnyScheduler['create']>>().toHaveProperty(
      'nextInterval'
    )
    // `AnySchedulerCore` keeps its own `newCard` options, not the memory form.
    // Both read the grades of an `any` env as numbers.
    expectTypeOf<AnySchedulerCore['newCard']>().parameter(0).not.toBeAny()
    expectTypeOf<
      AnySchedulerCore['ratings']['grades'][number]
    >().toEqualTypeOf<number>()
    expectTypeOf<
      AnyMemorySchedulerCore['ratings']['grades'][number]
    >().toEqualTypeOf<number>()

    // Passed as a value, it infers the same scheduler as a direct call.
    const definition = { model: SM2Model, chrono: dateChrono }
    const mapped = [definition].map(defineScheduler)
    expectTypeOf(definition).toExtend<Parameters<typeof defineScheduler>[0]>()
    expectTypeOf(mapped).toEqualTypeOf<
      ReturnType<typeof defineScheduler<typeof SM2Model, typeof dateChrono>>[]
    >()
    expect(mapped[0]?.create({ config }).nextInterval).toBeTypeOf('function')
  })

  it('keeps a model a Model when its create is typed any', () => {
    // biome-ignore lint/suspicious/noExplicitAny: an untyped legacy factory
    const legacyCreate: any = SM2Model.create
    const definition = {
      name: 'sm2-legacy',
      schema: SM2Model.schema,
      defaultValue: SM2Model.defaultValue,
      create: legacyCreate,
    }
    // biome-ignore lint/suspicious/noExplicitAny: an untyped definition
    const untyped: any = definition
    const model = defineModel(definition)

    expectTypeOf(model).toExtend<AnyModel>()
    expectTypeOf(defineModel(untyped)).toExtend<AnyModel>()
    const core = defineScheduler({ model, chrono: dateChrono }).create({
      config,
    })
    expectTypeOf(core.nextInterval).returns.toEqualTypeOf<number>()
    expect(core.nextInterval).toBeTypeOf('function')

    // A generic core is not known to solve.
    const { schema, defaultValue } = SM2Model
    type SM2Core = ReturnType<typeof SM2Model.create>
    const name = 'sm2-generic'
    const wrapMemoryCore = <T extends ReturnType<typeof SM2MemoryModel.create>>(
      memoryCore: T
    ) => {
      const memory = defineModel({
        name,
        schema,
        defaultValue,
        create: () => memoryCore,
      })
      // @ts-expect-error a generic memory core may solve nothing
      const solving: AnyModel = memory
      return solving
    }
    // A core that only may solve gives one memory model, not a union of two.
    type SM2MemoryCore = ReturnType<typeof SM2MemoryModel.create>
    const memoryCore = (): SM2MemoryCore => SM2MemoryModel.create({ config })
    const eitherCore = (): SM2Core | SM2MemoryCore => memoryCore()
    const memoryOnly = defineModel({
      name,
      schema,
      defaultValue,
      create: memoryCore,
    })
    const either = defineModel({
      name,
      schema,
      defaultValue,
      create: eitherCore,
    })
    expectTypeOf(either).toEqualTypeOf(memoryOnly)
    // A `create` that never returns says nothing about its core.
    const stub = defineModel({
      name,
      schema,
      defaultValue,
      create: () => {
        throw new Error('not implemented')
      },
    })

    expect(wrapMemoryCore).toBeTypeOf('function')
    expectTypeOf(stub).not.toBeNever()
    expectTypeOf(stub).toExtend<AnyModel>()
  })

  it('requires nextInterval when the type arguments are explicit', () => {
    const { schema, defaultValue } = SM2Model
    const defineExplicit = defineModel<
      'sm2-explicit',
      typeof schema.config,
      typeof schema.memoryState,
      null
    >
    type ExplicitCore = ReturnType<
      Parameters<typeof defineExplicit>[0]['create']
    >
    const name = 'sm2-explicit'

    // Nothing is inferred from `create`: it stays required, the model a Model.
    expectTypeOf<
      ExplicitCore['nextInterval']
    >().toEqualTypeOf<SM2NextInterval>()
    expectTypeOf(
      defineExplicit({ name, schema, defaultValue, create: SM2Model.create })
    ).toExtend<AnyModel>()
    const omitted = defineExplicit({
      name,
      schema,
      defaultValue,
      // @ts-expect-error explicit type arguments infer no MemoryModel
      create: SM2MemoryModel.create,
    })
    expect(omitted.name).toBe(name)
  })

  it('supports a custom rating scale and a custom forward result', () => {
    const packed = { stride: 3, values: [1, 2.5, 0] }
    const { schema, defaultValue } = SM2SixGradeModel
    const model = defineModel({
      name: 'sm2-six-grade-memory',
      ratings: sm2SixGradeScale,
      schema,
      defaultValue,
      create(ctx) {
        const { nextInterval: _, ...core } = SM2SixGradeModel.create(ctx)
        return { ...core, forward: () => packed }
      },
    })
    const solving = defineModel({
      name: 'sm2-six-grade-packed',
      ratings: sm2SixGradeScale,
      schema,
      defaultValue,
      create: (ctx) => ({
        ...SM2SixGradeModel.create(ctx),
        forward: () => packed,
      }),
    })
    const core = defineScheduler({ model, chrono: reviewedDateChrono }).create({
      config: { weights: SM2_SIX_GRADE_DEFAULT_WEIGHTS },
    })
    const card = core.newCard({ now: START })

    // With these, a model that solves is still a memory model.
    expectTypeOf(model).toExtend<AnyMemoryModel>()
    expectTypeOf(solving).toExtend<AnyMemoryModel>()
    expectTypeOf(solving).toExtend<AnyModel>()
    expectTypeOf(core).toExtend<AnyMemorySchedulerCore>()
    // A memory model's own scale is read, whether or not it solves.
    expectTypeOf<ModelGradeOf<typeof model>>().toEqualTypeOf<SM2SixGrade>()
    expectTypeOf<ModelGradeOf<typeof solving>>().toEqualTypeOf<SM2SixGrade>()
    expectTypeOf(core).not.toHaveProperty('nextInterval')
    expectTypeOf(core.model.forward).returns.toEqualTypeOf<typeof packed>()
    expect(core.review({ card, grade: 5, now: START }).card.lastReviewAt).toBe(
      START
    )
    // @ts-expect-error grade 6 is outside the six-grade scale
    expect(() => core.review({ card, grade: 6, now: START })).toThrow(
      SRSSchemaError
    )

    // Picked at runtime, it takes the shared grades and lists those of both.
    const { create } = defineScheduler({
      model: model as typeof model | typeof SM2MemoryModel,
      chrono: reviewedDateChrono,
    })
    type EitherCore = ReturnType<typeof create>
    expectTypeOf<
      Parameters<EitherCore['review']>[0]['grade']
    >().toEqualTypeOf<Grade>()
    expectTypeOf<EitherCore['ratings']['manual'][number]>().toEqualTypeOf<
      0 | -1
    >()

    const previewed = defineScheduler({
      model,
      chrono: reviewedDateChrono,
      preview: { grades: [5] },
    }).create({ config: { weights: SM2_SIX_GRADE_DEFAULT_WEIGHTS } })
    const outOfScale = () =>
      defineScheduler({
        model,
        chrono: reviewedDateChrono,
        // @ts-expect-error grade 9 is outside the six-grade scale
        preview: { grades: [9] },
      })
    expectTypeOf(previewed.ratings.preview).toEqualTypeOf<readonly 5[]>()
    expect(previewed.ratings.preview).toEqual([5])
    expect(outOfScale).toThrow('Invalid preview grade 9')
  })
})
