/** biome-ignore-all lint/suspicious/noExplicitAny: type-level widening for AnyMiddleware */

import type { Grade } from '@/primitives/rating.js'
import type { ScheduleStatus } from '@/primitives/status.js'
import type { AnySchedulerCore } from '@/scheduler/scheduler.js'
import type {
  AnyObjectSchema,
  AnyReviewInputSchema,
  Assign,
  Constrain,
  EmptyPart,
  FieldDefault,
  Prettify,
} from '@/schema/index.js'
import type {
  MiddlewareCardInitInputOf,
  MiddlewareContextConfig,
  MiddlewareContextObjectOf,
  MiddlewareContextReviewInput,
  MiddlewareEnv,
  MiddlewareResultObjectOf,
  MiddlewareSchemaOf,
} from './infer.js'

export type ReviewMiddlewareResult<Env extends MiddlewareEnv = MiddlewareEnv> =
  {
    readonly card: MiddlewareResultObjectOf<Env, 'card'>
    readonly revlog: MiddlewareResultObjectOf<Env, 'revlog'>
  }

export type RollbackMiddlewareResult<
  Env extends MiddlewareEnv = MiddlewareEnv,
> = {
  readonly card: MiddlewareResultObjectOf<Env, 'card'>
}

export interface MiddlewareContextBase<Env extends MiddlewareEnv> {
  readonly config: MiddlewareContextConfig<Env>
}

export type MiddlewareDefaultValueContext<
  Env extends MiddlewareEnv = MiddlewareEnv,
> = MiddlewareContextBase<Env> &
  (
    | {
        readonly operation: 'newCard'
        readonly input: MiddlewareCardInitInputOf<Env>
      }
    | {
        readonly operation: 'forget'
        readonly input: MiddlewareContextObjectOf<Env, 'card'>
      }
  )

export interface ReviewCandidateContext<G extends number = Grade> {
  /** Shared record identity is stable; interval policies update its entries. */
  readonly desiredRetention: DesiredRetentionByGrade<G>
  readonly step: (grade: G) => Readonly<Record<string, unknown>>
  /** Finds the most recently cached grade for a memory state. */
  readonly findGrade: (
    memoryState: Readonly<Record<string, unknown>>
  ) => G | undefined
  /** Throws `SRSOperationError` when the model defines no `nextInterval`. */
  readonly nextInterval: (
    memoryState: Readonly<Record<string, unknown>>,
    desiredRetention: number
  ) => number
}

/** Desired retention keyed by review grade. */
export type DesiredRetentionByGrade<G extends number = Grade> = Record<
  G,
  number
>

export interface NextIntervalMiddlewareContext<
  Env extends MiddlewareEnv = MiddlewareEnv,
> extends MiddlewareContextBase<Env> {
  /**
   * The scheduler itself. It and its `model` have `nextInterval` only when
   * the model defines it.
   */
  readonly instance: AnySchedulerCore
  /** Also carries the declared `schema.reviewInput` fields, read-only. */
  readonly input: {
    readonly card: MiddlewareContextObjectOf<Env, 'card'>
    readonly grade: Grade
    /** Explicit retention supplied to a standalone interval query. */
    readonly desiredRetention?: number
  } & MiddlewareContextReviewInput<Env>
  readonly elapsedDays: number
  scheduledDays: number | undefined
  readonly candidate: ReviewCandidateContext
}

export interface ReviewMiddlewareContext<
  Env extends MiddlewareEnv = MiddlewareEnv,
> extends NextIntervalMiddlewareContext<Env> {
  /**
   * Raw model.forgettingCurve result for the input card at elapsedDays, before
   * rating. May be NaN depending on the model and memory state; the scheduler
   * does not normalize it.
   */
  readonly retrievability: number
  readonly input: NextIntervalMiddlewareContext<Env>['input'] & {
    readonly now: unknown
  }
  readonly result: ReviewMiddlewareResult<Env>
}

export interface RollbackMiddlewareContext<
  Env extends MiddlewareEnv = MiddlewareEnv,
> extends MiddlewareContextBase<Env> {
  /** See `NextIntervalMiddlewareContext['instance']`. */
  readonly instance: AnySchedulerCore
  readonly input: {
    readonly card: MiddlewareContextObjectOf<Env, 'card'>
    readonly revlog: MiddlewareContextObjectOf<Env, 'revlog'>
  }
  readonly result: RollbackMiddlewareResult<Env>
}

export type MiddlewareHandler<Context> = (
  ctx: Context,
  next: () => void
) => void

export type NextIntervalMiddlewareHandler<
  Env extends MiddlewareEnv = MiddlewareEnv,
> = MiddlewareHandler<NextIntervalMiddlewareContext<Env>>

export type ReviewMiddlewareHandler<Env extends MiddlewareEnv = MiddlewareEnv> =
  MiddlewareHandler<ReviewMiddlewareContext<Env>>

export type RollbackMiddlewareHandler<
  Env extends MiddlewareEnv = MiddlewareEnv,
> = MiddlewareHandler<RollbackMiddlewareContext<Env>>

type MiddlewareScheduleStatus<Env extends MiddlewareEnv> = Env extends {
  readonly scheduleStatus: infer Status extends string
}
  ? readonly Status[]
  : undefined

export interface Middleware<
  Name extends PropertyKey = PropertyKey,
  Env extends MiddlewareEnv = MiddlewareEnv,
> {
  readonly name: Name
  readonly scheduleStatus?: MiddlewareScheduleStatus<Env>
  /**
   * Set when a review handler reads `ctx.scheduledDays` without declaring a
   * nextInterval handler. Chronologies with a `reviewed` time basis solve no
   * interval and reject such middleware.
   */
  readonly requiresInterval?: boolean

  readonly schema?: {
    readonly config?: Env['config']
    readonly cardInitInput?: Env['cardInitInput']
    /**
     * Extra fields read next to the card and grade of scheduler inputs. The
     * schema receives the whole input and returns only its own fields, which
     * handlers read from `ctx.input`; never stored on the card or revlog.
     */
    readonly reviewInput?: Env['reviewInput']
    readonly card?: Env['card']
    readonly revlog?: Env['revlog']
  }

  readonly defaultValue?: {
    readonly card?: FieldDefault<
      MiddlewareSchemaOf<Env, 'card', AnyObjectSchema>,
      MiddlewareDefaultValueContext<Env>
    >

    readonly revlog?: FieldDefault<
      MiddlewareSchemaOf<Env, 'revlog', AnyObjectSchema>,
      MiddlewareDefaultValueContext<Env>
    >
  }

  readonly handlers?: {
    /**
     * Shared interval policy for queries and reviews. During review, runs
     * inside this middleware's review handler at the same onion position.
     * Call next() to complete scheduling; apply interval overrides on unwind.
     */
    readonly nextInterval?: NextIntervalMiddlewareHandler<Env>
    readonly review?: ReviewMiddlewareHandler<Env>
    readonly rollback?: RollbackMiddlewareHandler<Env>
  }
}

export type AnyMiddleware = Middleware<any, any>

type MiddlewareDefinitionSchema = Pick<
  MiddlewareEnv,
  'config' | 'cardInitInput' | 'card' | 'revlog'
> & {
  readonly reviewInput?: AnyReviewInputSchema
}

type MiddlewareStatusEnv<Status extends string> = [Status] extends [never]
  ? EmptyPart
  : { readonly scheduleStatus: Status }

type MiddlewareDefinitionEnv<
  Schema extends MiddlewareDefinitionSchema,
  Status extends string,
> = Constrain<
  Prettify<Assign<MiddlewareStatusEnv<Status>, Schema>>,
  MiddlewareEnv,
  never
>

type MiddlewareStatusContext<
  Status extends string,
  InputKey extends 'card' | 'revlog',
  ResultKey extends 'card' | 'revlog',
> = {
  readonly input: {
    readonly [Key in InputKey]: {
      readonly scheduleStatus: ScheduleStatus | Status
    }
  }
  readonly result: {
    readonly [Key in ResultKey]: {
      scheduleStatus?: ScheduleStatus | Status
    }
  }
}

type MiddlewareDefinition<
  Schema extends MiddlewareDefinitionSchema,
  Name extends PropertyKey,
  Status extends string,
> = {
  readonly name: Name
  readonly scheduleStatus?: readonly Status[]
  readonly requiresInterval?: boolean
  readonly schema?: Schema
  readonly defaultValue?: Middleware<
    Name,
    MiddlewareDefinitionEnv<Schema, Status>
  >['defaultValue']
  readonly handlers?: {
    readonly nextInterval?: NextIntervalMiddlewareHandler<
      MiddlewareDefinitionEnv<Schema, Status>
    >
    readonly review?: MiddlewareHandler<
      ReviewMiddlewareContext<MiddlewareDefinitionEnv<Schema, Status>> &
        MiddlewareStatusContext<Status, 'card', 'card' | 'revlog'>
    >
    readonly rollback?: MiddlewareHandler<
      RollbackMiddlewareContext<MiddlewareDefinitionEnv<Schema, Status>> &
        MiddlewareStatusContext<Status, 'card' | 'revlog', 'card'>
    >
  }
}

export function defineMiddleware<
  const Name extends PropertyKey,
  const Schema extends MiddlewareDefinitionSchema = EmptyPart,
  const Status extends string = never,
>(
  definition: MiddlewareDefinition<Schema, Name, Status>
): Middleware<Name, MiddlewareDefinitionEnv<Schema, Status>> {
  return definition as Middleware<Name, MiddlewareDefinitionEnv<Schema, Status>>
}
