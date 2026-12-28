import type {
  AnyChrono,
  ChronoTimeNormalizerRuntimeSchema,
} from '@/chrono/chrono.js'
import type {
  AnyMiddleware,
  ReviewCandidateContext,
} from '@/middleware/index.js'
import type {
  AnyMemoryModel,
  AnyModel,
  AnyModelCore,
  MemoryModelCore,
} from '@/model/model.js'
import { State } from '@/primitives/state.js'
import {
  type ParsedReviewInput,
  parsedCardMemoryStateSymbol,
  parsedModelConfigSymbol,
  reviewInputOutputsSymbol,
} from '@/scheduler/scheduler-schema.js'
import { getAttachedValue } from '@/schema/attached-value.js'
import type {
  AnySchema,
  MiddlewareRuntimeHandler,
  Mutable,
  SchemaInput,
} from '@/schema/index.js'
import {
  assignEnumerableDataFields,
  createLazyIterable,
  desiredRetentionSchema,
  elapsedDaysSchema,
  parse,
  runMiddlewares,
  SRSOperationError,
  scheduledDaysSchema,
} from '@/schema/index.js'
import type { ScheduleResult } from './fields.js'
import { defaultSchedulerRatings, type SchedulerRatings } from './ratings.js'
import type {
  BlankSchedulerEnv,
  MemorySchedulerCore,
  SchedulerCore,
  SchedulerCoreEnv,
  SchedulerCoreInputGrade,
  SchedulerDefaultValue,
  SchedulerDefaultValueContext,
  SchedulerDefinition,
  SchedulerForwardInput,
  SchedulerNewCardFn,
  SchedulerNewCardOptions,
  SchedulerNextIntervalContext,
  SchedulerSchema,
} from './scheduler.js'
import {
  reviewedTimeBasis,
  scheduledTimeBasis,
  type TimeBasisRules,
} from './time-basis.js'

export interface BaseSchedulerContext<
  Env extends BlankSchedulerEnv,
  M extends AnyMemoryModel,
  C extends AnyChrono,
> {
  readonly model: M
  readonly chrono: C
  readonly ratings?: SchedulerRatings
  readonly schema: SchedulerSchema<Env>
  readonly defaultValue: SchedulerDefaultValue<Env>
  readonly middlewares?: readonly AnyMiddleware[]
  readonly config: SchemaInput<Env['config']>
}

interface PreparedReview<Env extends BlankSchedulerEnv> {
  readonly card: Readonly<SchedulerCoreEnv<Env>['card']['output']>
  readonly time: {
    readonly previous: SchedulerCoreEnv<Env>['chrono'] | null
    readonly current: SchedulerCoreEnv<Env>['chrono']
  }
  readonly elapsedDays: number
  readonly memoryState: Record<string, unknown>
  readonly retrievability: number
  readonly candidate: ReviewCandidateContext<number>
  readonly fields: ParsedReviewInput | undefined
}

type ReviewResultDraft<Env extends BlankSchedulerEnv> = {
  readonly card: Partial<Mutable<SchedulerCoreEnv<Env>['card']['output']>> &
    Record<string, unknown>
  readonly revlog: Partial<Mutable<SchedulerCoreEnv<Env>['revlog']['output']>> &
    Record<string, unknown>
}

type RollbackResultDraft<Env extends BlankSchedulerEnv> = {
  readonly card: Partial<Mutable<SchedulerCoreEnv<Env>['card']['output']>> &
    Record<string, unknown>
}

type NextIntervalMiddlewareOperationContext<Env extends BlankSchedulerEnv> = {
  readonly instance: MemorySchedulerCore<SchedulerCoreEnv<Env>>
  readonly config: Readonly<SchedulerCoreEnv<Env>['config']>
  readonly input: {
    readonly card: Readonly<SchedulerCoreEnv<Env>['card']['output']>
    readonly grade: number
    readonly desiredRetention?: number
  }
  readonly elapsedDays: number
  scheduledDays: number | undefined
  readonly candidate: ReviewCandidateContext<number>
}

type ReviewMiddlewareOperationContext<Env extends BlankSchedulerEnv> =
  NextIntervalMiddlewareOperationContext<Env> & {
    readonly retrievability: number
    readonly input: NextIntervalMiddlewareOperationContext<Env>['input'] & {
      readonly now: SchedulerCoreEnv<Env>['chrono']
    }
    readonly result: ReviewResultDraft<Env>
  }

type RollbackMiddlewareOperationContext<Env extends BlankSchedulerEnv> = {
  readonly instance: MemorySchedulerCore<SchedulerCoreEnv<Env>>
  readonly config: Readonly<SchedulerCoreEnv<Env>['config']>
  readonly input: {
    readonly card: Readonly<SchedulerCoreEnv<Env>['card']['output']>
    readonly revlog: Readonly<SchedulerCoreEnv<Env>['revlog']['output']>
  }
  readonly result: RollbackResultDraft<Env>
}

type NextIntervalRuntimeHandler<Env extends BlankSchedulerEnv> = (
  operation: NextIntervalMiddlewareOperationContext<Env>,
  next: () => void
) => void

type ReviewRuntimeHandler<Env extends BlankSchedulerEnv> = (
  operation: ReviewMiddlewareOperationContext<Env>,
  next: () => void
) => void

type RollbackRuntimeHandler<Env extends BlankSchedulerEnv> = (
  operation: RollbackMiddlewareOperationContext<Env>,
  next: () => void
) => void

type ReviewInputContext<Env extends BlankSchedulerEnv> =
  ReviewMiddlewareOperationContext<Env>['input']

type ScopableContext = {
  readonly input: object
  scheduledDays: number | undefined
}

const DEFAULT_DESIRED_RETENTION = 0.9
const FORWARD_PREPARE_OPTIONS = { freezeCard: false } as const

class ReviewInput<Env extends BlankSchedulerEnv>
  implements ReviewInputContext<Env>
{
  readonly #input: ReviewInputContext<Env>

  constructor(input: ReviewInputContext<Env>, fields?: ParsedReviewInput) {
    this.#input = input
    // Review input fields sit next to card, grade and now, read-only.
    for (const key in fields) {
      Object.defineProperty(this, key, { value: fields[key], enumerable: true })
    }
  }

  get card(): ReviewInputContext<Env>['card'] {
    return this.#input.card
  }

  set card(_value: ReviewInputContext<Env>['card']) {
    throw new Error('Review input card cannot be changed')
  }

  get grade(): number {
    return this.#input.grade
  }

  set grade(_value: number) {
    throw new Error('Review input grade cannot be changed')
  }

  get now(): SchedulerCoreEnv<Env>['chrono'] {
    return this.#input.now
  }

  set now(_value: SchedulerCoreEnv<Env>['chrono']) {
    throw new Error('Review input now cannot be changed')
  }
}

/** Whether a model core also solves `nextInterval`. */
// biome-ignore lint/suspicious/noExplicitAny: any memory core, as in AnyModelCore
function solvesInterval(core: MemoryModelCore<any>): core is AnyModelCore {
  return 'nextInterval' in core && typeof core.nextInterval === 'function'
}

/** The core every `BaseScheduler` implements; `nextInterval` adds to it. */
type BaseSchedulerCore<
  Env extends BlankSchedulerEnv,
  M extends AnyMemoryModel,
  C extends AnyChrono,
> = MemorySchedulerCore<
  SchedulerCoreEnv<Env>,
  ReturnType<M['create']>,
  ReturnType<C['create']>
>

export class BaseScheduler<
  Env extends BlankSchedulerEnv = BlankSchedulerEnv,
  M extends AnyMemoryModel = AnyModel,
  C extends AnyChrono = AnyChrono,
> implements BaseSchedulerCore<Env, M, C>
{
  readonly config: Readonly<SchedulerCoreEnv<Env>['config']>

  readonly model: ReturnType<M['create']>
  readonly chrono: ReturnType<C['create']>
  readonly ratings: BaseSchedulerCore<Env, M, C>['ratings']
  /** Present only when the model solves `nextInterval`. */
  declare readonly nextInterval?: SchedulerCore<
    SchedulerCoreEnv<Env>
  >['nextInterval']
  private readonly schedulerDefinition: SchedulerDefinition<M, C>
  private readonly timeBasis: TimeBasisRules
  private readonly defaultValue: SchedulerDefaultValue<Env>
  private readonly schema: SchedulerSchema<Env>
  private readonly nextIntervalHandlers: readonly (
    | NextIntervalRuntimeHandler<Env>
    | undefined
  )[]
  private readonly reviewHandlers: readonly (
    | ReviewRuntimeHandler<Env>
    | undefined
  )[]
  private readonly reviewIntervalHandlers: readonly (
    | ReviewRuntimeHandler<Env>
    | undefined
  )[]
  private readonly rollbackHandlers: readonly (
    | RollbackRuntimeHandler<Env>
    | undefined
  )[]
  // Each middleware's `schema.reviewInput`, aligned with the handler lists.
  private readonly nextIntervalInputSchemas: readonly (AnySchema | undefined)[]
  private readonly reviewIntervalInputSchemas: readonly (
    | AnySchema
    | undefined
  )[]

  constructor(ctx: BaseSchedulerContext<Env, M, C>) {
    const {
      model,
      chrono,
      ratings,
      schema,
      defaultValue,
      middlewares = [],
    } = ctx
    this.schedulerDefinition = Object.freeze({ model, chrono })
    this.timeBasis =
      chrono.timeBasis === 'reviewed' ? reviewedTimeBasis : scheduledTimeBasis
    this.ratings = (ratings ?? defaultSchedulerRatings) as typeof this.ratings
    this.schema = schema
    this.defaultValue = defaultValue

    const config = parse(schema.config, ctx.config)

    this.config = config
    this.model = model.create({
      config: getAttachedValue<typeof parsedModelConfigSymbol, typeof config>(
        config,
        parsedModelConfigSymbol
      ),
      bypass: true,
    }) as ReturnType<M['create']>
    this.chrono = Reflect.apply(chrono.create, chrono, [
      { config },
    ]) as ReturnType<C['create']>
    if (solvesInterval(this.model)) {
      this.nextInterval = (memoryState, desiredRetention, context) =>
        this.queryNextInterval(memoryState, desiredRetention, context)
    } else if (chrono.timeBasis !== 'reviewed') {
      throw new SRSOperationError(
        `Model ${String(model.name)} defines no nextInterval, which a chrono with a scheduled time basis needs`
      )
    }
    this.nextIntervalHandlers = middlewares.map(
      (middleware) => middleware.handlers?.nextInterval
    ) as readonly (NextIntervalRuntimeHandler<Env> | undefined)[]
    this.reviewHandlers = middlewares.map(
      (middleware) => middleware.handlers?.review
    ) as readonly (ReviewRuntimeHandler<Env> | undefined)[]
    // Keep interval policies at their middleware's original onion position.
    this.reviewIntervalHandlers = this.reviewHandlers.flatMap<
      ReviewRuntimeHandler<Env> | undefined
    >((handler, index) => [handler, this.nextIntervalHandlers[index]])
    this.rollbackHandlers = middlewares.map(
      (middleware) => middleware.handlers?.rollback
    ) as readonly (RollbackRuntimeHandler<Env> | undefined)[]
    this.nextIntervalInputSchemas = middlewares.map(
      (middleware) => middleware.schema?.reviewInput as AnySchema | undefined
    )
    this.reviewIntervalInputSchemas = this.nextIntervalInputSchemas.flatMap(
      (schema) => [schema, schema]
    )
  }

  get definition(): SchedulerDefinition<M, C> {
    return this.schedulerDefinition
  }

  private readonly createNewCard = (
    options?: SchedulerNewCardOptions<SchedulerCoreEnv<Env>>
  ) => {
    const { now, input } = parse<Env['cardInitInput']>(
      this.schema.cardInitInput,
      options === undefined ? {} : options
    )

    return this.defaultValue.newCard(
      {
        operation: 'newCard',
        config: this.config,
        input: input as Extract<
          SchedulerDefaultValueContext<Env>,
          { readonly operation: 'newCard' }
        >['input'],
      },
      this.parseNow(now)
    )
  }

  newCard = this.createNewCard as SchedulerNewCardFn<SchedulerCoreEnv<Env>>

  /**
   * Replays a review history and returns the card and revlog produced by each
   * review.
   *
   * The history is consumed as given: it must already be sorted by review time
   * and must not contain manual ratings. Each entry carries its own review
   * input fields; every entry is validated before the first review runs.
   */
  forward = (
    input: SchedulerForwardInput<
      SchedulerCoreEnv<Env>['chrono'],
      SchedulerCoreEnv<Env>['card']['input'],
      SchedulerCoreInputGrade<SchedulerCoreEnv<Env>>
    >
  ): ScheduleResult<
    SchedulerCoreEnv<Env>['card']['output'],
    SchedulerCoreEnv<Env>['revlog']['output']
  >[] => {
    type ForwardResult = ScheduleResult<
      SchedulerCoreEnv<Env>['card']['output'],
      SchedulerCoreEnv<Env>['revlog']['output']
    >

    const { history } = input

    // Nothing to replay: skip both the card initialization, which would
    // otherwise read the current time from the chronology, and the initial
    // card validation, for a result that stays empty either way.
    if (history.length === 0) return []

    const gradeSchema = this.ratings.gradeSchema
    const ratings = new Array<number>(history.length)
    const fieldsByReview =
      this.schema.reviewInput === undefined
        ? undefined
        : new Array<ParsedReviewInput | undefined>(history.length)
    for (let index = 0; index < history.length; index++) {
      ratings[index] = parse(gradeSchema, history[index].rating)
      if (fieldsByReview) {
        fieldsByReview[index] = this.parseReviewInput(history[index])
      }
    }

    const results: ForwardResult[] = new Array(history.length)
    const initialCard =
      input.initialCard == null
        ? this.createNewCard({
            now: history[0].reviewTime,
          } as SchedulerNewCardOptions<SchedulerCoreEnv<Env>>)
        : (input.initialCard as SchedulerNewCardOptions<SchedulerCoreEnv<Env>>)
    let card = parse(
      this.schema.card,
      initialCard
    ) as SchedulerCoreEnv<Env>['card']['output']

    for (let index = 0; index < history.length; index++) {
      const now = history[index].reviewTime
      const fields = fieldsByReview?.[index]
      const prepared = this.prepareParsedReview(
        card,
        now,
        fields,
        FORWARD_PREPARE_OPTIONS
      )
      const result = this.parseReviewResult(
        this.runReview(prepared, ratings[index], now)
      )

      results[index] = result
      card = result.card as SchedulerCoreEnv<Env>['card']['output']
    }

    return results
  }

  forget = (input: {
    readonly card: SchedulerCoreEnv<Env>['card']['input']
    readonly now?: SchedulerCoreEnv<Env>['chrono']
  }): SchedulerCoreEnv<Env>['card']['output'] => {
    const card = parse(
      this.schema.card,
      input.card
    ) as SchedulerCoreEnv<Env>['card']['output']
    const now = this.parseNow(input.now)

    return this.defaultValue.newCard(
      {
        operation: 'forget',
        config: this.config,
        input: card,
      },
      now
    ) as SchedulerCoreEnv<Env>['card']['output']
  }

  private queryNextInterval(
    memoryState: object,
    desiredRetention: number,
    context: SchedulerNextIntervalContext<
      SchedulerCoreEnv<Env>['card']['input'],
      SchedulerCoreInputGrade<SchedulerCoreEnv<Env>>
    >
  ): number {
    const grade = parse(this.ratings.gradeSchema, context.grade)
    const elapsedDays = parse(elapsedDaysSchema, context.elapsedDays)
    const retention = parse(desiredRetentionSchema, desiredRetention)
    const fields = this.parseReviewInput(context)
    const card = Object.freeze(
      parse(this.schema.card, context.card)
    ) as Readonly<SchedulerCoreEnv<Env>['card']['output']>
    const _memoryState = getAttachedValue<
      typeof parsedCardMemoryStateSymbol,
      Record<string, unknown>
    >(card, parsedCardMemoryStateSymbol)
    if (!_memoryState) {
      throw new Error('Parsed scheduler card is missing model memory state')
    }
    const nextMemoryState = parse(
      this.schedulerDefinition.model.schema.memoryState,
      memoryState
    ) as Record<string, unknown>
    const candidate = this.createCandidate(
      _memoryState,
      elapsedDays,
      fields,
      undefined,
      [grade, nextMemoryState],
      retention
    )
    const createInput = (extra: ParsedReviewInput | undefined) =>
      Object.freeze(
        assignEnumerableDataFields(
          { card, grade, desiredRetention: retention },
          extra
        )
      )
    const ctx: NextIntervalMiddlewareOperationContext<Env> = {
      instance: this,
      config: this.config,
      input: createInput(fields),
      elapsedDays,
      scheduledDays: undefined,
      candidate,
    }
    const handlers = this.scopeHandlers(
      this.nextIntervalHandlers,
      this.nextIntervalInputSchemas,
      ctx,
      fields,
      createInput
    )
    runMiddlewares(handlers, ctx, (ctx) => {
      const memoryState = ctx.candidate.step(ctx.input.grade)
      ctx.scheduledDays ??= ctx.candidate.nextInterval(
        memoryState,
        parse(
          desiredRetentionSchema,
          ctx.candidate.desiredRetention[ctx.input.grade]
        )
      )
    })
    return parse(scheduledDaysSchema, ctx.scheduledDays)
  }

  review = (input: {
    readonly card: SchedulerCoreEnv<Env>['card']['input']
    readonly grade: SchedulerCoreInputGrade<SchedulerCoreEnv<Env>>
    readonly now?: SchedulerCoreEnv<Env>['chrono']
  }): ScheduleResult<
    SchedulerCoreEnv<Env>['card']['output'],
    SchedulerCoreEnv<Env>['revlog']['output']
  > => {
    const { card: inputCard, grade: inputGrade } = input
    const grade = parse(this.ratings.gradeSchema, inputGrade)
    const now = this.parseNow(input.now)
    const fields = this.parseReviewInput(input)
    const prepared = this.prepareReview(inputCard, now, fields)
    return this.parseReviewResult(this.runReview(prepared, grade, now))
  }

  preview = ((input: {
    readonly card: SchedulerCoreEnv<Env>['card']['input']
    readonly now?: SchedulerCoreEnv<Env>['chrono']
  }) => {
    const inputCard = input.card
    const now = this.parseNow(input.now)
    // Parsed once; every grade shares the fields and the model's step input.
    const fields = this.parseReviewInput(input)
    const prepared = this.prepareReview(inputCard, now, fields)

    return createLazyIterable(this.ratings.preview, (grade) => {
      const { card, revlog } = this.parseReviewResult(
        this.runReview(prepared, grade, now)
      )
      return {
        grade,
        card,
        revlog,
      }
    })
  }) as BaseSchedulerCore<Env, M, C>['preview']

  rollback = (input: {
    readonly card: SchedulerCoreEnv<Env>['card']['output']
    readonly revlog: SchedulerCoreEnv<Env>['revlog']['output']
  }): SchedulerCoreEnv<Env>['card']['output'] => {
    const { card: inputCard, revlog: inputRevlog } = input
    const revlog = parse(
      this.schema.revlog,
      inputRevlog
    ) as SchedulerCoreEnv<Env>['revlog']['output']
    const card = parse(
      this.schema.card,
      inputCard
    ) as SchedulerCoreEnv<Env>['card']['output']

    const ctx: RollbackMiddlewareOperationContext<Env> = {
      instance: this,
      config: this.config,
      input: {
        card: Object.freeze(card),
        revlog: Object.freeze(revlog),
      },
      result: { card: {} },
    }

    runMiddlewares(this.rollbackHandlers, ctx, (ctx) =>
      this.finalizeRollback(ctx)
    )
    this.applyRollbackChronoDefaults(ctx.result, revlog)

    return parse(
      this.schema.card,
      ctx.result.card
    ) as SchedulerCoreEnv<Env>['card']['output']
  }

  private parseReviewInput(input: object): ParsedReviewInput | undefined {
    const schema = this.schema.reviewInput as AnySchema | undefined
    return schema && (parse(schema, input) as ParsedReviewInput)
  }

  /**
   * With several review input schemas, the handlers of a middleware with its
   * own schema read only that schema's output next to the core fields.
   */
  private scopeHandlers<Context extends ScopableContext>(
    handlers: readonly (MiddlewareRuntimeHandler<Context> | undefined)[],
    schemas: readonly (AnySchema | undefined)[],
    ctx: Context,
    fields: ParsedReviewInput | undefined,
    createInput: (fields: ParsedReviewInput) => Context['input']
  ): readonly (MiddlewareRuntimeHandler<Context> | undefined)[] {
    const outputs = fields?.[reviewInputOutputsSymbol]
    if (outputs === undefined) return handlers

    // One view of `ctx` per schema output; `scheduledDays` stays shared.
    const views = new Map<ParsedReviewInput, Context>()
    return handlers.map((handler, index) => {
      const own = outputs.get(schemas[index])
      if (handler === undefined || own === undefined) return handler
      let view = views.get(own)
      if (view === undefined) {
        view = Object.defineProperty(
          Object.assign({}, ctx, { input: createInput(own) }),
          'scheduledDays',
          {
            get: () => ctx.scheduledDays,
            set: (value: number | undefined) => {
              ctx.scheduledDays = value
            },
            enumerable: true,
          }
        )
        views.set(own, view)
      }
      const scoped = view
      return (_ctx, next) => handler(scoped, next)
    })
  }

  private prepareReview(
    inputCard: SchedulerCoreEnv<Env>['card']['input'],
    now: SchedulerCoreEnv<Env>['chrono'],
    fields: ParsedReviewInput | undefined
  ): PreparedReview<Env> {
    const parsedCard = parse(
      this.schema.card,
      inputCard
    ) as SchedulerCoreEnv<Env>['card']['output']
    return this.prepareParsedReview(parsedCard, now, fields)
  }

  private prepareParsedReview(
    parsedCard: SchedulerCoreEnv<Env>['card']['output'],
    now: SchedulerCoreEnv<Env>['chrono'],
    fields: ParsedReviewInput | undefined,
    { freezeCard = true }: { freezeCard?: boolean } = {}
  ): PreparedReview<Env> {
    const memoryState = getAttachedValue<
      typeof parsedCardMemoryStateSymbol,
      PreparedReview<Env>['memoryState']
    >(parsedCard, parsedCardMemoryStateSymbol)
    if (!memoryState) {
      throw new Error('Parsed scheduler card is missing model memory state')
    }

    const card = freezeCard ? Object.freeze(parsedCard) : parsedCard
    const time = parse<ChronoTimeNormalizerRuntimeSchema>(
      this.schedulerDefinition.chrono.normalize,
      {
        card,
        time: now,
      }
    ) as PreparedReview<Env>['time']

    this.timeBasis.checkLastReview(card, time)
    const _elapsedDays =
      card.state === State.New
        ? 0
        : this.chrono.difference(time.previous ?? time.current, now)
    const elapsedDays = elapsedDaysSchema.parse(_elapsedDays)

    const retrievability = this.model.forgettingCurve(memoryState, elapsedDays)
    return {
      card,
      time,
      elapsedDays,
      memoryState,
      retrievability,
      candidate: this.createCandidate(
        memoryState,
        elapsedDays,
        fields,
        retrievability
      ),
      fields,
    }
  }

  private createCandidate(
    memoryState: Record<string, unknown>,
    elapsedDays: number,
    fields: ParsedReviewInput | undefined,
    retrievability?: number,
    initial?: readonly [number, Record<string, unknown>],
    desiredRetention = DEFAULT_DESIRED_RETENTION
  ): ReviewCandidateContext<number> {
    const memoryStateByGrade = new Map<number, Record<string, unknown>>(
      initial ? [initial] : undefined
    )
    const gradeByMemoryState = new Map<
      Readonly<Record<string, unknown>>,
      number
    >()
    // Only a model that declares `schema.reviewInput` reads its own fields.
    const modelSchema = this.schedulerDefinition.model.schema.reviewInput
    const reviewInput =
      fields &&
      modelSchema &&
      (fields[reviewInputOutputsSymbol]?.get(modelSchema) ?? fields)
    const step = (grade: number): Record<string, unknown> => {
      let nextMemoryState = memoryStateByGrade.get(grade)
      if (nextMemoryState === undefined) {
        retrievability ??= this.model.forgettingCurve(memoryState, elapsedDays)
        nextMemoryState = this.model.step(
          reviewInput === undefined
            ? { memoryState, rating: grade, elapsedDays, retrievability }
            : {
                memoryState,
                rating: grade,
                elapsedDays,
                retrievability,
                reviewInput,
              }
        ) as Record<string, unknown>
        memoryStateByGrade.set(grade, nextMemoryState)
      }
      gradeByMemoryState.set(nextMemoryState, grade)
      return nextMemoryState
    }
    const findGrade = (nextMemoryState: Readonly<Record<string, unknown>>) =>
      gradeByMemoryState.get(nextMemoryState)
    const intervalCache = new Map<
      Readonly<Record<string, unknown>>,
      Map<number, number>
    >()
    const nextInterval = (
      nextMemoryState: Readonly<Record<string, unknown>>,
      desiredRetention: number
    ): number => {
      let inner = intervalCache.get(nextMemoryState)
      if (inner) {
        const cached = inner.get(desiredRetention)
        if (cached !== undefined) return cached
      } else {
        inner = new Map()
        intervalCache.set(nextMemoryState, inner)
      }
      // Only a middleware asks this of a model that defines no `nextInterval`.
      const model = this.model
      if (!solvesInterval(model)) {
        throw new SRSOperationError(
          `Model ${String(this.schedulerDefinition.model.name)} defines no nextInterval, so no interval can be solved`
        )
      }
      const value = model.nextInterval(nextMemoryState, desiredRetention)
      inner.set(desiredRetention, value)
      return value
    }

    const retentionByGrade: Record<number, number> = {}
    const gradeList = this.ratings.grades
    for (let index = 0; index < gradeList.length; index++) {
      retentionByGrade[gradeList[index]] = desiredRetention
    }

    return {
      desiredRetention: retentionByGrade,
      step,
      findGrade,
      nextInterval,
    }
  }

  private runReview(
    prepared: PreparedReview<Env>,
    grade: number,
    now: SchedulerCoreEnv<Env>['chrono']
  ): ReviewResultDraft<Env> {
    const { fields } = prepared
    const input = { card: prepared.card, grade, now }
    const ctx: ReviewMiddlewareOperationContext<Env> = {
      instance: this,
      config: this.config,
      input: new ReviewInput<Env>(input, fields),
      elapsedDays: prepared.elapsedDays,
      retrievability: prepared.retrievability,
      scheduledDays: undefined,
      candidate: prepared.candidate,
      result: { card: {}, revlog: {} },
    }
    const handlers = this.scopeHandlers(
      this.reviewIntervalHandlers,
      this.reviewIntervalInputSchemas,
      ctx,
      fields,
      (scoped) => new ReviewInput<Env>(input, scoped)
    )

    // The interval is solved by the innermost middleware defineScheduler
    // appends; the candidate caches the step it already ran.
    runMiddlewares(handlers, ctx, (ctx) => {
      this.finalizeReview(prepared, ctx, ctx.candidate.step(ctx.input.grade))
    })
    this.applyReviewChronoDefaults(prepared, ctx)
    return ctx.result
  }

  private parseReviewResult(
    result: ReviewResultDraft<Env>
  ): ScheduleResult<
    SchedulerCoreEnv<Env>['card']['output'],
    SchedulerCoreEnv<Env>['revlog']['output']
  > {
    return {
      card: parse(
        this.schema.card,
        result.card
      ) as SchedulerCoreEnv<Env>['card']['output'],
      revlog: parse(
        this.schema.revlog,
        result.revlog
      ) as SchedulerCoreEnv<Env>['revlog']['output'],
    }
  }

  private finalizeReview(
    prepared: PreparedReview<Env>,
    ctx: ReviewMiddlewareOperationContext<Env>,
    newMemoryState: Readonly<Record<string, unknown>>
  ): ReviewResultDraft<Env> {
    const { memoryState } = prepared
    const { grade } = ctx.input
    const result = ctx.result

    assignEnumerableDataFields(result.card, newMemoryState, {
      state: State.Review,
      scheduleStatus: 'review',
    })
    assignEnumerableDataFields(result.revlog, memoryState, {
      rating: grade,
      state: prepared.card.state,
      scheduleStatus: prepared.card.scheduleStatus,
    })
    return result
  }

  private finalizeRollback(
    ctx: RollbackMiddlewareOperationContext<Env>
  ): RollbackResultDraft<Env>['card'] {
    const result = ctx.result
    const revlog = ctx.input.revlog

    assignEnumerableDataFields(
      result.card,
      parse(this.schedulerDefinition.model.schema.memoryState, revlog)
    )
    result.card.state = revlog.state
    result.card.scheduleStatus = revlog.scheduleStatus

    return result.card
  }

  private applyReviewChronoDefaults(
    prepared: PreparedReview<Env>,
    ctx: ReviewMiddlewareOperationContext<Env>
  ): void {
    const {
      result,
      scheduledDays,
      input: { now },
    } = ctx
    const cardTime = this.timeBasis.cardTime(this.chrono, now, scheduledDays)
    const chronoCardDefault = this.schedulerDefinition.chrono.defaultValue?.card
    if (chronoCardDefault) {
      assignEnumerableDataFields(
        result.card,
        chronoCardDefault({
          config: this.config,
          time: cardTime(),
          previous: now,
        })
      )
    }

    const chronoRevlogDefault =
      this.schedulerDefinition.chrono.defaultValue?.revlog
    if (chronoRevlogDefault) {
      assignEnumerableDataFields(
        result.revlog,
        chronoRevlogDefault({
          config: this.config,
          time: this.timeBasis.revlogTime(prepared.time, now),
          previous: { previous: prepared.time.previous, current: now },
        })
      )
    }
  }

  private applyRollbackChronoDefaults(
    result: RollbackResultDraft<Env>,
    revlog: Readonly<SchedulerCoreEnv<Env>['revlog']['output']>
  ): void {
    const chronoCardSchema = this.schedulerDefinition.chrono.schema.card
    if (!chronoCardSchema) {
      return
    }
    const normalizedTime = parse<ChronoTimeNormalizerRuntimeSchema>(
      this.schedulerDefinition.chrono.normalize,
      {
        revlog,
      }
    )
    const isNew = revlog.state === State.New
    const cardFields = this.schedulerDefinition.chrono.defaultValue?.card?.({
      config: this.config,
      previous: isNew ? null : normalizedTime.previous,
      time: normalizedTime.current,
    })
    if (cardFields) {
      assignEnumerableDataFields(result.card, cardFields)
    }
  }

  private parseNow(now?: unknown): SchedulerCoreEnv<Env>['chrono'] {
    return now === undefined
      ? this.chrono.now()
      : parse(this.schedulerDefinition.chrono.schema.time, now)
  }
}
