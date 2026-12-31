/** biome-ignore-all lint/suspicious/noExplicitAny: type-level widening for AnyModel / AnyModelCore */
import type { Grade } from '@/primitives/rating.js'
import type {
  RatingScale,
  RatingScaleCertainGradeOf,
  RatingScaleGradeOf,
  RatingScaleRatingOf,
} from '@/primitives/rating-scale.js'
import type {
  AnyObjectSchema,
  AnyReviewInputSchema,
  AnySchema,
  BoundsPrefix,
  FlattenObject,
  IsAny,
  IsSameType,
  Prettify,
  SchemaInput,
  SchemaOutput,
} from '@/schema/index.js'

// ==========
// Model Core
// ==========
export interface ModelStepInput<
  MemoryState extends object,
  G extends number = Grade,
> {
  readonly memoryState: Readonly<MemoryState> | null
  readonly rating: G
  readonly elapsedDays: number
  readonly retrievability?: number
}

/** `step` input and `forward` item part of a model with `schema.reviewInput`. */
export interface ModelReviewInput<ReviewInput extends object = object> {
  /** The parsed fields, frozen and shared by every grade of one call. */
  readonly reviewInput: Readonly<ReviewInput>
}

export interface ModelReview<G extends number = Grade> {
  readonly rating: G
  readonly deltaT: number
}

export interface ModelForwardInput<
  MemoryState extends object,
  G extends number = Grade,
  Review extends ModelReview<G> = ModelReview<G>,
> {
  readonly history: readonly Review[]
  readonly initialState?: Readonly<MemoryState> | null
}

type ModelBoundsShape<MemoryState extends object> = {
  readonly [Key in string & keyof MemoryState as MemoryState[Key] extends number
    ?
        | `${BoundsPrefix<Key, MemoryState>}Min`
        | `${BoundsPrefix<Key, MemoryState>}Max`
    : never]: number
}

export type ModelBounds<MemoryState extends object> = Prettify<
  ModelBoundsShape<MemoryState>
>

export type BlankModelCoreEnv = {
  readonly config?: unknown
  readonly memoryState: object
  readonly algorithm: unknown
  /**
   * Overrides the `forward` result type. A non-array result must be a packed
   * typed array with one fixed-width row per review, in history order.
   */
  readonly forwardResult?: unknown
  /** Grades accepted by `step` and `forward`; omitted for the default `Grade`. */
  readonly grade?: number
  /** Parsed `schema.reviewInput` fields; omitted when the model declares none. */
  readonly reviewInput?: unknown
}

type ModelCoreConfig<Env extends BlankModelCoreEnv> = Env extends {
  readonly config: infer Config
}
  ? Config
  : unknown

/** Defaults to one memory state per review unless the env sets `forwardResult`. */
type ModelForwardResult<Env extends BlankModelCoreEnv> =
  IsAny<Env> extends true
    ? readonly Env['memoryState'][]
    : Env extends { readonly forwardResult: infer Result }
      ? Result
      : readonly Env['memoryState'][]

type ModelCoreGrade<Env extends BlankModelCoreEnv> =
  IsAny<Env> extends true
    ? any
    : Env extends { readonly grade: infer G extends number }
      ? G
      : Grade

// Adds nothing without `reviewInput`, keeping hovers unchanged; with `any` the
// input may carry one. In functions generic over the env, TypeScript checks
// arguments against the last branch only, so plain inputs keep compiling.
type ModelCoreReviewInput<Fields> =
  IsSameType<unknown, Fields> extends false
    ? ModelReviewInput<Extract<Fields, object>>
    : IsAny<Fields> extends true
      ? Partial<ModelReviewInput<any>>
      : unknown

// Method parameters compare bivariantly, so models that require review input
// stay assignable to `AnyModelCore`, whose calls are still checked.
type ModelInputFn<Fields, Fn extends (...args: any) => unknown> =
  IsAny<Fields> extends true
    ? { call(...args: Parameters<Fn>): ReturnType<Fn> }['call']
    : Fn

export interface ModelCore<Env extends BlankModelCoreEnv = BlankModelCoreEnv> {
  readonly config: ModelCoreConfig<Env>
  readonly bounds: ModelBounds<Env['memoryState']>
  readonly algorithm: Env['algorithm']
  readonly step: ModelInputFn<
    Env['reviewInput'],
    (
      input: ModelStepInput<Env['memoryState'], ModelCoreGrade<Env>> &
        ModelCoreReviewInput<Env['reviewInput']>
    ) => Env['memoryState']
  >
  readonly nextInterval: (
    memoryState: Readonly<Env['memoryState']>,
    desiredRetention: number
  ) => number
  readonly forgettingCurve: (
    memoryState: Readonly<Env['memoryState']>,
    elapsedDays: number
  ) => number
  readonly forward: ModelInputFn<
    Env['reviewInput'],
    (
      input: ModelForwardInput<
        Env['memoryState'],
        ModelCoreGrade<Env>,
        ModelReview<ModelCoreGrade<Env>> &
          ModelCoreReviewInput<Env['reviewInput']>
      >
    ) => ModelForwardResult<Env>
  >
}

export type AnyModelCore = ModelCore<any>

// ==========
// Model
// ==========

export type BlankModelSchema = {
  readonly config: AnySchema
  readonly memoryState: AnyObjectSchema
  readonly reviewInput?: AnyReviewInputSchema
}

// `any` infers the `AnyReviewInputSchema` bound.
type ModelReviewInputSchema<Schema extends BlankModelSchema> = Schema extends {
  readonly reviewInput: infer ReviewInput extends AnyReviewInputSchema
}
  ? ReviewInput
  : undefined

export interface ModelSchema<
  Schema extends BlankModelSchema = BlankModelSchema,
> {
  readonly config: Schema['config']
  readonly memoryState: Schema['memoryState']
  /**
   * Extra fields read next to the card and grade of scheduler inputs and
   * passed to `step` as `reviewInput`; never stored on the card or revlog.
   */
  readonly reviewInput?: ModelReviewInputSchema<Schema>
}

export type ModelCreate<
  Schema extends BlankModelSchema,
  Algorithm = unknown,
> = (ctx: {
  readonly config:
    | SchemaInput<Schema['config']>
    | SchemaOutput<Schema['config']>
  readonly migrate?: boolean
  readonly clip?: boolean
  readonly check?: boolean
  /**
   * The config has already been parsed by the scheduler schema.
   * Model implementations should use it directly and skip create-time
   * validation, migration, clipping, range checks, and freezing.
   */
  readonly bypass?: boolean
}) => Schema extends unknown
  ? ModelCore<
      {
        readonly config: SchemaOutput<Schema['config']>
        readonly memoryState: SchemaOutput<Schema['memoryState']>
        readonly algorithm: Algorithm
      } & ModelCreateEnvExtras<Schema>
    >
  : never

// `Model` passes its env as `Schema`, so a declared `forwardResult` or
// `grade` carries over. Omitted keys add nothing, keeping hovers unchanged.
type ModelCreateEnvExtras<Schema> =
  IsAny<Schema> extends true
    ? { readonly grade: any; readonly reviewInput: any }
    : (Schema extends { readonly forwardResult: infer Result }
        ? { readonly forwardResult: Result }
        : unknown) &
        (Schema extends { readonly grade: infer G extends number }
          ? { readonly grade: G }
          : unknown) &
        (Schema extends {
          readonly reviewInput: infer ReviewInput extends AnySchema
        }
          ? { readonly reviewInput: SchemaOutput<ReviewInput> }
          : unknown)

export type BlankModelEnv = {
  readonly name: string | symbol
  readonly config: AnySchema
  readonly memoryState: AnyObjectSchema
  readonly algorithm: unknown
  readonly forwardResult?: unknown
  /** Non-manual rating values; omitted for the default `Grade`. */
  readonly grade?: number
  /** Every rating value, manual ones included; set together with `grade`. */
  readonly rating?: number
  /** Declared `schema.reviewInput`; omitted when the model reads none. */
  readonly reviewInput?: AnyReviewInputSchema
}

type ModelRatings<Env extends BlankModelEnv> =
  IsAny<Env> extends true
    ? RatingScale | undefined
    : Env extends { readonly grade: number }
      ? RatingScale
      : undefined

export interface Model<Env extends BlankModelEnv = BlankModelEnv> {
  readonly name: Env['name']
  readonly ratings?: ModelRatings<Env>
  readonly schema: ModelSchema<Env>
  readonly defaultValue: {
    readonly memoryState: (ctx: {
      readonly config: SchemaOutput<Env['config']>
    }) => SchemaInput<Env['memoryState']>
  }
  readonly create: ModelCreate<Env, Env['algorithm']>
}

export type AnyModel = Model<any>

type DefineModelGrade<Ratings extends RatingScale | undefined> = [
  undefined,
] extends [Ratings]
  ? Grade
  : RatingScaleGradeOf<Exclude<Ratings, undefined>>

type RequiredRatingsOfDefinition<Definition> = [Definition] extends [
  { readonly ratings: infer Scale extends RatingScale },
]
  ? Scale
  : undefined

type DefineModelKeys<Name, Ratings> =
  | { readonly name: Name; readonly ratings: NonNullable<Ratings> }
  | ([Ratings] extends [undefined]
      ? { readonly name: Name; readonly ratings?: undefined }
      : never)

type DefinedModelRatingsEnv<Scale extends RatingScale> =
  | {
      readonly grade: RatingScaleGradeOf<Scale>
      readonly rating: RatingScaleRatingOf<Scale>
    }
  | (number extends RatingScaleGradeOf<Scale>
      ? never
      : Exclude<
            RatingScaleGradeOf<Scale>,
            RatingScaleCertainGradeOf<Scale>
          > extends never
        ? never
        : {
            readonly grade: RatingScaleCertainGradeOf<Scale>
            readonly rating: RatingScaleRatingOf<Scale>
          })

/**
 * The env of a `defineModel` result. A custom scale contributes its grade and
 * rating values; default `forwardResult` and ratings are omitted so hovers and
 * declarations stay unchanged.
 */
type DefinedModelEnv<
  Name extends string | symbol,
  ConfigSchema extends AnySchema,
  MemoryStateSchema extends AnyObjectSchema,
  Algorithm,
  ForwardResult,
  Scale extends RatingScale | undefined,
  ReviewInputSchema extends AnyReviewInputSchema | undefined,
> = FlattenObject<
  {
    readonly name: Name
    readonly config: ConfigSchema
    readonly memoryState: MemoryStateSchema
    readonly algorithm: Algorithm
  } & ([ForwardResult] extends [readonly SchemaOutput<MemoryStateSchema>[]]
    ? unknown
    : { readonly forwardResult: ForwardResult }) &
    (Scale extends RatingScale ? DefinedModelRatingsEnv<Scale> : unknown) &
    ([ReviewInputSchema] extends [AnyReviewInputSchema]
      ? { readonly reviewInput: ReviewInputSchema }
      : unknown)
>

type DefineModelReviewInput<
  ReviewInputSchema extends AnyReviewInputSchema | undefined,
> = [ReviewInputSchema] extends [AnyReviewInputSchema]
  ? ModelReviewInput<SchemaOutput<ReviewInputSchema>>
  : unknown

// `step` and `forward` are replaced so `defineModel` can infer `ForwardResult`
// and work with generic `Ratings` parameters without deferred env conditionals.
type DefineModelCreate<
  Schema extends BlankModelSchema,
  Algorithm,
  ForwardResult,
  Ratings extends RatingScale | undefined,
  ReviewInputSchema extends AnyReviewInputSchema | undefined,
> = (...args: Parameters<ModelCreate<Schema, Algorithm>>) => Omit<
  ModelCore<{
    readonly config: SchemaOutput<Schema['config']>
    readonly memoryState: SchemaOutput<Schema['memoryState']>
    readonly algorithm: Algorithm
  }>,
  'step' | 'forward'
> & {
  readonly step: (
    input: ModelStepInput<
      SchemaOutput<Schema['memoryState']>,
      DefineModelGrade<Ratings>
    > &
      DefineModelReviewInput<ReviewInputSchema>
  ) => SchemaOutput<Schema['memoryState']>
  readonly forward: (
    input: ModelForwardInput<
      SchemaOutput<Schema['memoryState']>,
      DefineModelGrade<Ratings>,
      ModelReview<DefineModelGrade<Ratings>> &
        DefineModelReviewInput<ReviewInputSchema>
    >
  ) => ForwardResult
}

export function defineModel<
  const Name extends string | symbol,
  const ConfigSchema extends AnySchema,
  const MemoryStateSchema extends AnyObjectSchema,
  const Algorithm,
  ForwardResult = readonly SchemaOutput<MemoryStateSchema>[],
  const Ratings extends RatingScale | undefined = undefined,
  const Definition extends DefineModelKeys<Name, Ratings> = DefineModelKeys<
    Name,
    Ratings
  >,
  const ReviewInputSchema extends AnyReviewInputSchema | undefined = undefined,
>(
  definition: Definition & {
    readonly name: Name
    readonly ratings?: Ratings
    readonly schema: {
      readonly config: ConfigSchema
      readonly memoryState: MemoryStateSchema
      /** See `ModelSchema['reviewInput']`. */
      readonly reviewInput?: ReviewInputSchema
    }
    readonly defaultValue: {
      readonly memoryState: (ctx: {
        readonly config: SchemaOutput<ConfigSchema>
      }) => SchemaInput<MemoryStateSchema>
    }
    readonly create: DefineModelCreate<
      {
        readonly config: ConfigSchema
        readonly memoryState: MemoryStateSchema
      },
      Algorithm,
      ForwardResult,
      Ratings,
      ReviewInputSchema
    >
  }
) {
  return definition as unknown as Model<
    DefinedModelEnv<
      Name,
      ConfigSchema,
      MemoryStateSchema,
      Algorithm,
      ForwardResult,
      RequiredRatingsOfDefinition<Definition>,
      ReviewInputSchema
    >
  >
}
