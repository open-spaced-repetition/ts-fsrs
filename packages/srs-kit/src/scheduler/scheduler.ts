/** biome-ignore-all lint/suspicious/noExplicitAny: type-level widening for AnyScheduler */

import type { AnyChrono, AnyChronoCore } from '@/chrono/chrono.js'
import type { AnyMiddleware } from '@/middleware/index.js'
import type { AnyModel, AnyModelCore, Model } from '@/model/model.js'
import type { Grade, Rating } from '@/primitives/rating.js'
import type {
  AnyObjectSchema,
  AnySchema,
  Assign,
  EmptyPart,
  FlattenObject,
  IsAny,
  IsSameType,
  Mutable,
  Prettify,
  SchemaInput,
  SchemaOutput,
  SRSSchema,
} from '@/schema/index.js'
import type {
  GradedPreviewResult,
  PreviewResult,
  ScheduleResult,
  SchedulerCoreFields,
  SchedulerRevlogCoreFields,
} from './fields.js'
import type { ExtendSchedulerEnv } from './infer.js'
import type { SchedulerRatings } from './ratings.js'

// ==========
// Schedule Result
// ==========

type PreviewResultFor<
  Env extends { card: object; revlog: object },
  G extends number,
> =
  IsSameType<G, Grade> extends true
    ? PreviewResult<Env>
    : GradedPreviewResult<Env, G>

// ==========
// Rating Scale Env Helpers
// ==========

/** Rating values a scheduler env may carry; omitted for the default scale. */
type SchedulerRatingsEnv = {
  readonly grade?: number
  readonly rating?: number
  readonly preview?: number
}

type SchedulerEnvValue<
  Env extends SchedulerRatingsEnv,
  Key extends keyof SchedulerRatingsEnv,
  Default,
> =
  IsAny<Env> extends true
    ? number
    : Env extends { readonly [K in Key]: infer Value extends number }
      ? Value
      : Default

export type SchedulerEnvGrade<Env extends SchedulerRatingsEnv> =
  SchedulerEnvValue<Env, 'grade', Grade>

type SchedulerEnvRating<Env extends SchedulerRatingsEnv> = SchedulerEnvValue<
  Env,
  'rating',
  Rating
>

type SchedulerEnvPreviewGrade<Env extends SchedulerRatingsEnv> =
  SchedulerEnvValue<Env, 'preview', SchedulerEnvGrade<Env>>

/**
 * Grades that every env of a union accepts: `keyof` a union keeps shared keys.
 * Written in the branch, because hovers and errors print the name of an alias.
 */
export type SchedulerCoreInputGrade<Env extends BlankSchedulerCoreEnv> =
  IsAny<Env> extends true
    ? any
    : number &
        keyof (Env extends { readonly grade: infer G extends number }
          ? Record<G, unknown>
          : Record<Grade, unknown>)

type CarryRatingsKey<Env, Key extends keyof SchedulerRatingsEnv> = [
  Env,
] extends [{ readonly [K in Key]: infer Value extends number }]
  ? { readonly [K in Key]: Value }
  : unknown

/**
 * Keeps the env's rating values when middleware extends it. `{} &`, as a bare
 * `unknown` would absorb the other envs of a union. `Env` has no constraint:
 * declarations of generic callers would fail it (TS2344).
 */
export type CarrySchedulerRatingsEnv<Env> = Env extends unknown
  ? {} & CarryRatingsKey<Env, 'grade'> &
      CarryRatingsKey<Env, 'rating'> &
      CarryRatingsKey<Env, 'preview'>
  : never

// ==========
// Scheduler Core
// ==========

export type BlankSchedulerCoreEnv = {
  readonly config: object
  readonly cardInitInput?: object
  readonly card: {
    readonly input: object
    readonly output: object
  }
  readonly revlog: {
    readonly input: object
    readonly output: object
  }
  readonly chrono: unknown
  readonly scheduleStatus: string
  readonly grade?: number
  readonly rating?: number
  readonly preview?: number
  /** Review input fields accepted next to the card; omitted when none. */
  readonly reviewInput?: object
  /** Definition with the concrete model, if it reads review input; omitted otherwise. */
  readonly definition?: SchedulerDefinition
}

/**
 * Adds the env's review input fields to a scheduler input, if it has any. An
 * `any` env accepts any input, so cores that require review input fields stay
 * assignable to `AnySchedulerCore` under strict function types.
 */
type SchedulerReviewInputArg<Env extends BlankSchedulerCoreEnv, Base> =
  IsAny<Env> extends true
    ? any
    : Env extends { readonly reviewInput: infer Fields extends object }
      ? IsAny<Fields> extends true
        ? Base
        : FlattenObject<Base & Fields>
      : Base

type SchedulerCoreForwardItem<Env extends BlankSchedulerCoreEnv> = ForwardItem<
  Env['chrono'],
  SchedulerCoreInputGrade<Env>
>

// Keeps `SchedulerForwardInput<Time, Card, G>` when the env has no review input.
type SchedulerCoreForwardInput<Env extends BlankSchedulerCoreEnv> =
  IsAny<Env> extends true
    ? SchedulerForwardInput<any, any, any, any>
    : Env extends { readonly reviewInput: object }
      ? SchedulerForwardInput<
          Env['chrono'],
          Env['card']['input'],
          SchedulerCoreInputGrade<Env>,
          SchedulerReviewInputArg<Env, SchedulerCoreForwardItem<Env>>
        >
      : SchedulerForwardInput<
          Env['chrono'],
          Env['card']['input'],
          SchedulerCoreInputGrade<Env>
        >

/** The env's concrete definition, if it carries one. */
type SchedulerCoreDefinition<Env extends BlankSchedulerCoreEnv> =
  IsAny<Env> extends true
    ? SchedulerDefinition
    : Env extends {
          readonly definition: infer Definition extends SchedulerDefinition
        }
      ? Definition
      : SchedulerDefinition

type SchedulerCoreCardInitInput<Env extends BlankSchedulerCoreEnv> =
  Env extends {
    readonly cardInitInput: infer Input extends object
  }
    ? Input
    : { readonly now?: Env['chrono'] }

export type SchedulerNewCardOptions<Env extends BlankSchedulerCoreEnv> =
  FlattenObject<SchedulerCoreCardInitInput<Env>>

// Keep the mapped option types inline so QuickInfo expands them. Cards use
// FlattenObject: an inline `{ [K in keyof X]: X[K] }` prints X twice in
// declarations of generic callers, and the two copies do not match (TS2536).
export type SchedulerNewCardFn<Env extends BlankSchedulerCoreEnv> =
  SchedulerCoreCardInitInput<Env> extends infer Input
    ? EmptyPart extends SchedulerNewCardOptions<Env>
      ? (
          options?: Input extends unknown
            ? { [Key in keyof Input]: Input[Key] }
            : never
        ) => FlattenObject<Env['card']['output']>
      : (
          options: Input extends unknown
            ? { [Key in keyof Input]: Input[Key] }
            : never
        ) => FlattenObject<Env['card']['output']>
    : never

export interface ForwardItem<Time, G extends number = Grade> {
  readonly rating: G
  readonly reviewTime: Time
}

export interface SchedulerForwardInput<
  Time,
  Card,
  G extends number = Grade,
  Item extends ForwardItem<Time, G> = ForwardItem<Time, G>,
> {
  /**
   * Keep the array and its entries unchanged until forward() returns, including in model and middleware callbacks.
   * Each entry also carries its own review input fields, if the scheduler declares any.
   */
  readonly history: readonly Item[]
  readonly initialCard?: Card
}

export interface SchedulerNextIntervalContext<Card, G extends number = Grade> {
  readonly card: Card
  readonly grade: G
  readonly elapsedDays: number
}

export interface SchedulerDefinition<
  Model extends AnyModel = AnyModel,
  Chrono extends AnyChrono = AnyChrono,
> {
  readonly model: Model
  readonly chrono: Chrono
}

export interface SchedulerCore<
  Env extends BlankSchedulerCoreEnv = BlankSchedulerCoreEnv,
  M extends AnyModelCore = AnyModelCore,
  C extends AnyChronoCore = AnyChronoCore,
> {
  readonly model: M
  readonly chrono: C
  /**
   * Keeps the concrete model when it declares `schema.reviewInput`, so a
   * model-only replay can read that schema's input fields.
   */
  readonly definition: SchedulerCoreDefinition<Env>
  // One per env of a union, so that `manual` excludes only its own grades.
  readonly ratings: Env extends unknown
    ? SchedulerRatings<
        SchedulerEnvGrade<Env>,
        SchedulerEnvRating<Env>,
        SchedulerEnvPreviewGrade<Env>
      >
    : never
  readonly config: Readonly<Env['config']>
  readonly newCard: SchedulerNewCardFn<Env>
  readonly forward: (
    input: SchedulerCoreForwardInput<Env>
  ) => ScheduleResult<Env['card']['output'], Env['revlog']['output']>[]
  readonly forget: (input: {
    readonly card: Env['card']['input']
    readonly now?: Env['chrono']
  }) => FlattenObject<Env['card']['output']>
  /**
   * Resolves the interval policy from an already computed post-rating state.
   * Runs nextInterval handlers only; does not advance the card or chronology.
   */
  readonly nextInterval: (
    memoryState: Parameters<M['nextInterval']>[0],
    desiredRetention: number,
    context: SchedulerReviewInputArg<
      Env,
      SchedulerNextIntervalContext<
        Env['card']['input'],
        SchedulerCoreInputGrade<Env>
      >
    >
  ) => number
  /** Review input fields, if any, are read next to the card and grade. */
  readonly review: (
    input: SchedulerReviewInputArg<
      Env,
      {
        readonly card: Env['card']['input']
        readonly grade: SchedulerCoreInputGrade<Env>
        readonly now?: Env['chrono']
      }
    >
  ) => ScheduleResult<Env['card']['output'], Env['revlog']['output']>
  /** Review input fields, if any, are parsed once and shared by every grade. */
  readonly preview: (
    input: SchedulerReviewInputArg<
      Env,
      {
        readonly card: Env['card']['input']
        readonly now?: Env['chrono']
      }
    >
  ) => PreviewResultFor<
    ScheduleResult<Env['card']['output'], Env['revlog']['output']>,
    SchedulerEnvPreviewGrade<Env>
  >
  readonly rollback: (input: {
    readonly card: Env['card']['output']
    readonly revlog: Env['revlog']['output']
  }) => FlattenObject<Env['card']['output']>
}

export type AnySchedulerCore = SchedulerCore<any>

// ==========
// Scheduler
// ==========

export type SchedulerCardInitSchema<
  Time,
  Input extends object = EmptyPart,
  Output extends object = EmptyPart,
> = SRSSchema<{
  input: Prettify<Assign<Input, { readonly now?: Time }>>
  output: {
    readonly input: Output
    readonly now?: unknown
  }
}>

export type BlankSchedulerEnv = {
  readonly chrono: unknown
  readonly config: AnySchema
  readonly cardInitInput: SRSSchema<{
    input: object
    output: {
      readonly input: object
      readonly now?: unknown
    }
  }>
  readonly card: AnyObjectSchema
  readonly revlog: AnyObjectSchema
  readonly scheduleStatus: string
  readonly grade?: number
  readonly rating?: number
  readonly preview?: number
  /** Model and middleware review input fields; omitted when none declared. */
  readonly reviewInput?: SRSSchema<{ input: object; output: object }>
}

type SchedulerSchemaReviewInput<Env extends BlankSchedulerEnv> =
  IsAny<Env> extends true
    ? BlankSchedulerEnv['reviewInput']
    : Env extends {
          readonly reviewInput: NonNullable<BlankSchedulerEnv['reviewInput']>
        }
      ? Env['reviewInput']
      : undefined

type SchedulerCoreFieldSchemaPartFields<
  Env extends BlankSchedulerEnv,
  Key extends 'card' | 'revlog',
  Direction extends 'input' | 'output',
> = FlattenObject<
  Assign<
    Direction extends 'input' ? SchemaInput<Env[Key]> : SchemaOutput<Env[Key]>,
    Key extends 'card'
      ? SchedulerCoreFields<Env['scheduleStatus']>
      : SchedulerRevlogCoreFields<Env['scheduleStatus'], SchedulerEnvGrade<Env>>
  >
>

type SchedulerCoreFieldSchemaPart<
  Env extends BlankSchedulerEnv,
  Key extends 'card' | 'revlog',
  Direction extends 'input' | 'output',
> = FlattenObject<
  Direction extends 'input'
    ? Readonly<SchedulerCoreFieldSchemaPartFields<Env, Key, Direction>>
    : Mutable<SchedulerCoreFieldSchemaPartFields<Env, Key, Direction>>
>

export interface SchedulerSchema<
  Env extends BlankSchedulerEnv = BlankSchedulerEnv,
> {
  readonly config: Env['config']
  readonly cardInitInput: Env['cardInitInput']
  /**
   * Validates the review input fields of a `review`, `preview` or
   * `nextInterval` input or forward history item with every model and
   * middleware schema, so the input must satisfy each of them. A key that
   * several schemas return takes the value of the last registered one that
   * returns it, so a later optional key keeps the earlier value type too.
   * `undefined` unless one of them declares `schema.reviewInput`.
   */
  readonly reviewInput: SchedulerSchemaReviewInput<Env>
  readonly card: Env['card']
  readonly revlog: Env['revlog']
  readonly scheduleStatus: SRSSchema<{
    input: Env['scheduleStatus']
    output: Env['scheduleStatus']
  }>
}

export type SchedulerUseFn<
  Name extends string | symbol,
  Env extends BlankSchedulerEnv,
  M extends AnyModel = AnyModel,
  C extends AnyChrono = AnyChrono,
> = <const AddedMWs extends readonly AnyMiddleware[]>(
  ...middlewares: AddedMWs
) => CustomScheduler<
  Name,
  FlattenObject<ExtendSchedulerEnv<Env, AddedMWs>>,
  M,
  C
>

export type SchedulerCoreEnv<Env extends BlankSchedulerEnv> = {
  readonly config: SchemaOutput<Env['config']>
  readonly cardInitInput: SchemaInput<Env['cardInitInput']>
  readonly card: {
    readonly input: SchedulerCoreFieldSchemaPart<Env, 'card', 'input'>
    readonly output: SchedulerCoreFieldSchemaPart<Env, 'card', 'output'>
  }
  readonly revlog: {
    readonly input: SchedulerCoreFieldSchemaPart<Env, 'revlog', 'input'>
    readonly output: SchedulerCoreFieldSchemaPart<Env, 'revlog', 'output'>
  }
  readonly chrono: Env['chrono']
  readonly scheduleStatus: Env['scheduleStatus']
}

/** The env's review input fields; adds nothing when it declares none. */
type SchedulerCoreReviewInputEnv<Env extends BlankSchedulerEnv> = [
  Env,
] extends [{ readonly reviewInput: infer Schema extends AnySchema }]
  ? { readonly reviewInput: SchemaInput<Schema> }
  : unknown

/**
 * Carries the concrete model when it declares `schema.reviewInput`; adds
 * nothing otherwise, keeping hovers unchanged. The chronology stays widened.
 */
type SchedulerCoreDefinitionEnv<M extends AnyModel> =
  IsAny<M> extends true
    ? unknown
    : M extends Model<infer ModelEnv>
      ? IsAny<ModelEnv> extends true
        ? unknown
        : ModelEnv extends { readonly reviewInput: AnySchema }
          ? { readonly definition: SchedulerDefinition<M> }
          : unknown
      : unknown

export type SchedulerDefaultValueContext<Env extends BlankSchedulerEnv> =
  | {
      readonly operation: 'newCard'
      readonly config: Readonly<SchemaOutput<Env['config']>>
      readonly input: Readonly<SchemaOutput<Env['cardInitInput']>['input']>
    }
  | {
      readonly operation: 'forget'
      readonly config: Readonly<SchemaOutput<Env['config']>>
      readonly input: Readonly<SchedulerCoreEnv<Env>['card']['output']>
    }

export interface SchedulerDefaultValue<Env extends BlankSchedulerEnv> {
  readonly newCard: (
    ctx: SchedulerDefaultValueContext<Env>,
    time: Env['chrono']
  ) => FlattenObject<SchedulerCoreEnv<Env>['card']['output']>
}

export type SchedulerCreate<
  Env extends BlankSchedulerEnv = BlankSchedulerEnv,
  M extends AnyModel = AnyModel,
  C extends AnyChrono = AnyChrono,
> = (ctx: {
  readonly config: SchemaInput<Env['config']>
}) => SchedulerCore<
  Prettify<
    SchedulerCoreEnv<Env> &
      CarrySchedulerRatingsEnv<Env> &
      SchedulerCoreReviewInputEnv<Env> &
      SchedulerCoreDefinitionEnv<M>
  >,
  ReturnType<M['create']>,
  ReturnType<C['create']>
>

/**
 * Scheduler definition that can be extended into independent middleware
 * branches and materialized with create().
 */
export interface CustomScheduler<
  Name extends string | symbol = string | symbol,
  Env extends BlankSchedulerEnv = BlankSchedulerEnv,
  M extends AnyModel = AnyModel,
  C extends AnyChrono = AnyChrono,
> {
  readonly name: Name
  readonly modelDef: M
  readonly chronoDef: C
  readonly defaultValue: SchedulerDefaultValue<Env>
  readonly schema: SchedulerSchema<Env>
  readonly create: SchedulerCreate<Env, M, C>

  /**
   * Returns a new scheduler definition extended with the supplied middleware.
   * The current scheduler and any cores created from it remain unchanged.
   */
  readonly use: SchedulerUseFn<Name, Env, M, C>
}

export type AnyScheduler = CustomScheduler<any, any, any, any>
