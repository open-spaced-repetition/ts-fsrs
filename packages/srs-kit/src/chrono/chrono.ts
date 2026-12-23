/** biome-ignore-all lint/suspicious/noExplicitAny: type-level widening for AnyChrono */
import type { StandardSchemaV1 } from '@vendor/standard-schema.js'
import type {
  AnyObjectSchema,
  AnySchema,
  EmptyPart,
  emptyObjectSchema,
  FieldDefault,
  IsAny,
  SchemaInput,
  SchemaOutput,
} from '../schema/index.js'

// ==========
// Chrono Core
// ==========
export interface ChronoCore<Time> {
  readonly now: () => Time
  /**
   * Compares two time values in chronological order.
   *
   * Returns a negative number when `left` is earlier than `right`, zero when
   * they are equal, and a positive number when `left` is later than `right`.
   * Callers decide how to compare values when a chronology omits this method.
   */
  readonly compare?: (left: Time, right: Time) => number
  /**
   * Returns the distance from the previous review time to the current time.
   */
  readonly difference: (from: Time, to: Time) => number
  readonly add: (from: Time, days: number) => Time
}

export type AnyChronoCore = ChronoCore<any>

// ==========
// Chrono Environment
// ==========
export type BlankChronoEnv = {
  readonly time: AnySchema
  readonly config?: AnySchema
  readonly fields: {
    readonly card?: AnyObjectSchema
    readonly revlog?: AnyObjectSchema
  }
}

type ChronoConfigSchema<Env extends BlankChronoEnv> = Env extends {
  readonly config: infer Config
}
  ? Extract<Config, AnySchema>
  : never

type ChronoFieldSchema<
  Env extends BlankChronoEnv,
  Key extends keyof BlankChronoEnv['fields'],
> = Extract<Env['fields'][Key], AnyObjectSchema>

type ChronoConfig<Env extends BlankChronoEnv> = [
  ChronoConfigSchema<Env>,
] extends [never]
  ? Record<string, never>
  : SchemaOutput<ChronoConfigSchema<Env>>

type ChronoPart<Key extends PropertyKey, Value> = [Value] extends [never]
  ? EmptyPart
  : { readonly [K in Key]: Value }

type ChronoSchemaFields<Env extends BlankChronoEnv> = ChronoPart<
  'card',
  ChronoFieldSchema<Env, 'card'>
> &
  ChronoPart<'revlog', ChronoFieldSchema<Env, 'revlog'>>

// ==========
// Chrono Time Normalization
// ==========
export interface ChronoNormalizedTime<Time> {
  /** Previous event time, or null when no previous event exists. */
  readonly previous: Time | null
  /**
   * Normalized time value; Date/Temporal presets use the dueAt value
   * stored on the card or revlog. A `reviewed` time basis has no due time and
   * uses the time of the review instead.
   */
  readonly current: Time
}

type ChronoReviewNormalizationInput<Time, CardFields> = [CardFields] extends [
  never,
]
  ? { readonly time: Time }
  : { readonly card: Readonly<CardFields>; readonly time: Time }

type ChronoRollbackNormalizationInput<RevlogFields> = [RevlogFields] extends [
  never,
]
  ? never
  : { readonly revlog: Readonly<RevlogFields> }

export type ChronoTimeNormalizerInput<
  Time,
  CardFields = never,
  RevlogFields = never,
> =
  | ChronoReviewNormalizationInput<Time, CardFields>
  | ChronoRollbackNormalizationInput<RevlogFields>

type ChronoNormalizerCardInput<Env extends BlankChronoEnv> = [
  ChronoFieldSchema<Env, 'card'>,
] extends [never]
  ? never
  : SchemaInput<ChronoFieldSchema<Env, 'card'>>

type ChronoNormalizerRevlogInput<Env extends BlankChronoEnv> = [
  ChronoFieldSchema<Env, 'revlog'>,
] extends [never]
  ? never
  : SchemaInput<ChronoFieldSchema<Env, 'revlog'>>

export type ChronoTimeNormalizer<Env extends BlankChronoEnv = BlankChronoEnv> =
  StandardSchemaV1<
    ChronoTimeNormalizerInput<
      SchemaOutput<Env['time']>,
      ChronoNormalizerCardInput<Env>,
      ChronoNormalizerRevlogInput<Env>
    >,
    ChronoNormalizedTime<SchemaOutput<Env['time']>>
  >

type ChronoTimeNormalizerRuntimeEnv = {
  readonly time: StandardSchemaV1<unknown, unknown>
  readonly fields: {
    readonly card: StandardSchemaV1<unknown, object>
    readonly revlog: StandardSchemaV1<unknown, object>
  }
}

export type ChronoTimeNormalizerRuntimeSchema =
  ChronoTimeNormalizer<ChronoTimeNormalizerRuntimeEnv>

// ==========
// Chrono
// ==========
/**
 * What the times written by a chronology mean.
 *
 * - `scheduled`: a review solves the next interval and the card stores when it
 *   is next planned.
 * - `reviewed`: a review solves no interval and the card stores only when it
 *   was last reviewed.
 *
 * Named apart from the `review` schedule status so both literal unions keep
 * their declared order in editor hovers.
 */
export type ChronoTimeBasis = 'scheduled' | 'reviewed'

export interface ChronoDefaultCtx<
  Config,
  Value,
  Key extends 'card' | 'revlog' = 'revlog',
> {
  readonly config: Readonly<Config>
  /**
   * `scheduled` time basis: the planned time being written, the next due time
   * for cards and the pre-review one for revlogs. `reviewed` time basis: the
   * actual time of the event, the review itself or the card's creation.
   */
  readonly time: Value
  /** Cards store the time of the previous event, or null if there is no previous event; revlogs receive normalized times where `current` is the time at that event. */
  readonly previous?: Key extends 'card'
    ? Value | null
    : Readonly<ChronoNormalizedTime<Value>>
}

export type ChronoDefaultRuntimeFn = (
  ctx: ChronoDefaultCtx<unknown, unknown, 'card'>
) => object

export type AnyChronoSchema = {
  readonly time: AnySchema
  readonly config?: AnySchema
  readonly card?: AnyObjectSchema
  readonly revlog?: AnyObjectSchema
}

export type ChronoSchema<Env extends BlankChronoEnv = BlankChronoEnv> =
  IsAny<Env> extends true
    ? AnyChronoSchema
    : {
        readonly time: Env['time']
      } & ChronoPart<'config', ChronoConfigSchema<Env>> &
        ChronoSchemaFields<Env>

type ChronoDefaultPart<
  Env extends BlankChronoEnv,
  Key extends 'card' | 'revlog',
> = [ChronoFieldSchema<Env, Key>] extends [never]
  ? EmptyPart
  : {
      readonly [K in Key]?: FieldDefault<
        ChronoFieldSchema<Env, Key>,
        ChronoDefaultCtx<ChronoConfig<Env>, SchemaOutput<Env['time']>, Key>
      >
    }

export type ChronoDefaultValue<Env extends BlankChronoEnv = BlankChronoEnv> =
  Readonly<ChronoDefaultPart<Env, 'card'> & ChronoDefaultPart<Env, 'revlog'>>

export type ChronoCreate<Env extends BlankChronoEnv = BlankChronoEnv> = [
  ChronoConfigSchema<Env>,
] extends [never]
  ? () => ChronoCore<SchemaOutput<Env['time']>>
  : ChronoConfigSchema<Env> extends typeof emptyObjectSchema
    ? (ctx?: {
        readonly config: SchemaOutput<ChronoConfigSchema<Env>>
      }) => ChronoCore<SchemaOutput<Env['time']>>
    : (ctx: {
        readonly config: SchemaOutput<ChronoConfigSchema<Env>>
      }) => ChronoCore<SchemaOutput<Env['time']>>

export interface Chrono<Env extends BlankChronoEnv = BlankChronoEnv> {
  /** Defaults to `scheduled`. */
  readonly timeBasis?: ChronoTimeBasis
  readonly schema: ChronoSchema<Env>
  readonly normalize: ChronoTimeNormalizer<Env>
  readonly defaultValue: ChronoDefaultValue<Env>
  readonly create: ChronoCreate<Env>
}

export type AnyChrono = Chrono<any>
