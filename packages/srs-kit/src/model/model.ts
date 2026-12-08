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

/**
 * Added to `step` inputs and `forward` history items of a model that declares
 * `schema.reviewInput`.
 */
export interface ModelReviewInput<ReviewInput extends object = object> {
  /**
   * The parsed `schema.reviewInput` fields of this review. Frozen, and shared
   * by every grade of one review, preview or interval query.
   */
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
  readonly reviewInput?: object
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

// Adds nothing unless the env declares `reviewInput`, keeping hovers unchanged.
// An `any` env or review input accepts any input, so cores that require review
// input stay assignable to `AnyModelCore` under strict function types.
type ModelCoreReviewInput<Env extends BlankModelCoreEnv> =
  IsAny<Env> extends true
    ? any
    : Env extends { readonly reviewInput: infer ReviewInput extends object }
      ? IsAny<ReviewInput> extends true
        ? any
        : ModelReviewInput<ReviewInput>
      : unknown

type ModelCoreForwardInput<Env extends BlankModelCoreEnv> =
  IsAny<ModelCoreReviewInput<Env>> extends true
    ? ModelForwardInput<Env['memoryState'], ModelCoreGrade<Env>, any>
    : ModelCoreReviewInput<Env> extends ModelReviewInput<infer ReviewInput>
      ? ModelForwardInput<
          Env['memoryState'],
          ModelCoreGrade<Env>,
          ModelReview<ModelCoreGrade<Env>> & ModelReviewInput<ReviewInput>
        >
      : ModelForwardInput<Env['memoryState'], ModelCoreGrade<Env>>

export interface ModelCore<Env extends BlankModelCoreEnv = BlankModelCoreEnv> {
  readonly config: ModelCoreConfig<Env>
  readonly bounds: ModelBounds<Env['memoryState']>
  readonly algorithm: Env['algorithm']
  readonly step: (
    input: ModelStepInput<Env['memoryState'], ModelCoreGrade<Env>> &
      ModelCoreReviewInput<Env>
  ) => Env['memoryState']
  readonly nextInterval: (
    memoryState: Readonly<Env['memoryState']>,
    desiredRetention: number
  ) => number
  readonly forgettingCurve: (
    memoryState: Readonly<Env['memoryState']>,
    elapsedDays: number
  ) => number
  readonly forward: (
    input: ModelCoreForwardInput<Env>
  ) => ModelForwardResult<Env>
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

type ModelReviewInputSchema<Schema extends BlankModelSchema> =
  IsAny<Schema> extends true
    ? AnyReviewInputSchema | undefined
    : Schema extends {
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
   * Extra fields read from `review`, `preview` and `nextInterval` inputs and
   * forward history items, next to the card and grade, and passed to `step` as
   * `reviewInput`. They are never stored on the card or revlog.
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

// `Model` passes its env as `Schema`, so a declared `forwardResult`, `grade`
// or `reviewInput` carries over. Omitted keys add nothing, keeping hovers
// unchanged.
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
 * rating values, and a review input schema its `reviewInput`; default
 * `forwardResult`, ratings and an omitted review input add nothing, so hovers
 * and declarations stay unchanged.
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
