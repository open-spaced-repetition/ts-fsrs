import type { AnyChrono } from '@/chrono/chrono.js'
import type {
  ChronoCardOf,
  ChronoConfigPart,
  ChronoRevlogOf,
  ChronoTimeOf,
} from '@/chrono/infer.js'
import type { MiddlewareConfigPart } from '@/middleware/config.js'
import type {
  AnyMiddleware,
  MiddlewareCardInitInputResolveOf,
  MiddlewareCardOf,
  MiddlewareReviewInputResolveOf,
  MiddlewareRevlogOf,
  MiddlewareStatusOf,
} from '@/middleware/index.js'
import type {
  ModelConfigInputOf,
  ModelConfigOf,
  ModelGradeOf,
  ModelMemoryOf,
} from '@/model/infer.js'
import type { AnyMemoryModel, MemoryModel, Model } from '@/model/model.js'
import type { Grade } from '@/primitives/rating.js'
import type { ScheduleStatus } from '@/primitives/status.js'
import type {
  AnyReviewInputSchema,
  AnySchema,
  Assign,
  AssignFields,
  EmptyPart,
  FlattenObject,
  HasSchema,
  IsAny,
  MergeAllObjects,
  MergePart,
  Mutable,
  Prettify,
  SchemaInput,
  SchemaInputOf,
  SchemaOutput,
  SchemaOutputOf,
  SRSSchema,
} from '@/schema/index.js'
import type {
  SchedulerCoreFields,
  SchedulerRevlogCoreFields,
} from './fields.js'
import type {
  BlankSchedulerEnv,
  CarrySchedulerRatingsEnv,
  SchedulerCardInitSchema,
  SchedulerEnvGrade,
} from './scheduler.js'

export type SchedulerConfigOf<T extends HasSchema<'config'>> = SchemaOutputOf<
  T,
  'config'
>

export type SchedulerConfigInputOf<T extends HasSchema<'config'>> = {
  [Key in keyof SchemaInputOf<T, 'config'>]: SchemaInputOf<T, 'config'>[Key]
}

export type SchedulerConfigOutputOf<T extends HasSchema<'config'>> = {
  [Key in keyof SchemaOutputOf<T, 'config'>]: SchemaOutputOf<T, 'config'>[Key]
}

export type SchedulerConfigInput<
  M extends AnyMemoryModel,
  C extends AnyChrono,
  MWs extends readonly AnyMiddleware[],
> = ModelConfigInputOf<M> &
  ChronoConfigPart<C, 'input'> &
  MiddlewareConfigPart<MWs, 'input'>

export type SchedulerConfigOutput<
  M extends AnyMemoryModel,
  C extends AnyChrono,
  MWs extends readonly AnyMiddleware[],
> = ModelConfigOf<M> &
  ChronoConfigPart<C, 'output'> &
  MiddlewareConfigPart<MWs, 'output'>

// Scheduler Env schemas are SRSSchema, so read their type arguments directly.
// SchemaInput/SchemaOutput go through '~standard' (an Omit intersection), and
// paying that on every chained use() exceeds the instantiation depth (TS2589).
type EnvSchemaOf<S extends AnySchema, Mode extends 'input' | 'output'> =
  S extends SRSSchema<infer Definition>
    ? Definition[Mode]
    : Mode extends 'input'
      ? SchemaInput<S>
      : SchemaOutput<S>

type KeysOfEach<T> = T extends unknown ? keyof T : never

type HasAddedKeys<Input, Output> = [
  KeysOfEach<Input> | KeysOfEach<Output>,
] extends [never]
  ? false
  : true

type ExtendSchedulerConfigFields<
  Env extends BlankSchedulerEnv,
  AddedMWs extends readonly AnyMiddleware[],
  Mode extends 'input' | 'output',
> = AssignFields<
  EnvSchemaOf<Env['config'], Mode>,
  MiddlewareConfigPart<AddedMWs, Mode>,
  'preserve'
>

type ExtendSchedulerConfig<
  Env extends BlankSchedulerEnv,
  AddedMWs extends readonly AnyMiddleware[],
> =
  HasAddedKeys<
    MiddlewareConfigPart<AddedMWs, 'input'>,
    MiddlewareConfigPart<AddedMWs, 'output'>
  > extends true
    ? SRSSchema<{
        input: ExtendSchedulerConfigFields<Env, AddedMWs, 'input'>
        output: ExtendSchedulerConfigFields<Env, AddedMWs, 'output'>
      }>
    : Env['config']

type MiddlewareCardInitInputFields<
  MWs extends readonly AnyMiddleware[],
  Mode extends 'input' | 'output',
> = MergePart<
  MergeAllObjects<MiddlewareCardInitInputResolveOf<MWs[number], Mode>>
>

type ExtendSchedulerCardInitInput<
  Env extends BlankSchedulerEnv,
  AddedMWs extends readonly AnyMiddleware[],
> = AssignFields<
  EnvSchemaOf<Env['cardInitInput'], 'input'>,
  Assign<
    MiddlewareCardInitInputFields<AddedMWs, 'input'>,
    { readonly now?: Env['chrono'] }
  >,
  'preserve'
>

type ExtendSchedulerCardInitOutput<
  Env extends BlankSchedulerEnv,
  AddedMWs extends readonly AnyMiddleware[],
> = AssignFields<
  EnvSchemaOf<Env['cardInitInput'], 'output'>['input'],
  MiddlewareCardInitInputFields<AddedMWs, 'output'>,
  'preserve'
>

type ExtendSchedulerCardInitSchema<
  Env extends BlankSchedulerEnv,
  AddedMWs extends readonly AnyMiddleware[],
> =
  HasAddedKeys<
    MiddlewareCardInitInputFields<AddedMWs, 'input'>,
    MiddlewareCardInitInputFields<AddedMWs, 'output'>
  > extends true
    ? SRSSchema<{
        input: ExtendSchedulerCardInitInput<Env, AddedMWs>
        output: {
          readonly input: ExtendSchedulerCardInitOutput<Env, AddedMWs>
          readonly now?: unknown
        }
      }>
    : Env['cardInitInput']

/**
 * The model's `reviewInput` as a scheduler env; adds nothing without one or
 * for `AnyModel`. Read from `schema`, as `Model<infer Env>` loses it for a
 * model defined with another copy of these types. The `any` input tells
 * `AnyModel` from a schema whose output is as wide, like `object`.
 */
type ModelReviewInputEnv<M extends AnyMemoryModel> = M extends {
  readonly schema: {
    readonly reviewInput?: infer Schema extends AnySchema | undefined
  }
}
  ? [Schema] extends [undefined]
    ? // biome-ignore lint/complexity/noBannedTypes: `unknown` would absorb a union
      {}
    : [AnyReviewInputSchema, IsAny<SchemaInput<NonNullable<Schema>>>] extends [
          Schema,
          true,
        ]
      ? // biome-ignore lint/complexity/noBannedTypes: `unknown` would absorb a union
        {}
      : {
          readonly reviewInput: SRSSchema<{
            input: SchemaInput<NonNullable<Schema>>
            output: SchemaOutput<NonNullable<Schema>>
          }>
        }
  : // biome-ignore lint/complexity/noBannedTypes: `unknown` would absorb a union
    {}

// Every schema validates the same raw input, so input fields intersect; one
// parameter per schema keeps a schema's own union or `unknown` input whole.
type ReviewInputParam<Input> = (input: Input) => void

type IntersectReviewInputs<Params> = [Params] extends [
  ReviewInputParam<infer Input>,
]
  ? Input
  : never

type MiddlewareReviewInputParam<MW> = MW extends unknown
  ? ReviewInputParam<MiddlewareReviewInputResolveOf<MW, 'input'>>
  : never

type RequiredReviewInputKey<Fields> = {
  [Key in keyof Fields]-?: EmptyPart extends Pick<Fields, Key> ? never : Key
}[keyof Fields]

// Outputs merge in registration order, as at runtime: a key a later schema may
// leave out keeps the earlier value type next to its own.
type AssignReviewInputOutput<Left, Right> = FlattenObject<
  {
    [Key in keyof Left as Key extends RequiredReviewInputKey<Right>
      ? never
      : Key]: Key extends keyof Right ? Left[Key] | Right[Key] : Left[Key]
  } & {
    [Key in keyof Right as Key extends RequiredReviewInputKey<Right>
      ? Key
      : Key extends keyof Left
        ? never
        : Key]: Right[Key]
  }
>

// A tuple merges in order. An array of unknown order and length may leave out
// any key, so its fields count as optional.
type MiddlewareReviewInputOutput<
  MWs extends readonly AnyMiddleware[],
  Left = EmptyPart,
> = MWs extends readonly [
  infer MW,
  ...infer Rest extends readonly AnyMiddleware[],
]
  ? MiddlewareReviewInputOutput<
      Rest,
      AssignReviewInputOutput<Left, MiddlewareReviewInputResolveOf<MW>>
    >
  : MWs extends readonly []
    ? Left
    : AssignReviewInputOutput<
        Left,
        Partial<
          MergePart<
            MergeAllObjects<MiddlewareReviewInputResolveOf<MWs[number]>>
          >
        >
      >

type MiddlewareReviewInputFields<MWs extends readonly AnyMiddleware[]> =
  IntersectReviewInputs<MiddlewareReviewInputParam<MWs[number]>>

type EnvReviewInputFields<Env, Mode extends 'input' | 'output'> = [
  Env,
] extends [{ readonly reviewInput: infer Schema extends AnySchema }]
  ? EnvSchemaOf<Schema, Mode>
  : EmptyPart

/** `reviewInput` of an env extended with middleware; adds nothing without. */
type ExtendSchedulerReviewInputEnv<
  Env,
  AddedMWs extends readonly AnyMiddleware[],
> = Env extends unknown
  ? HasAddedKeys<
      MiddlewareReviewInputFields<AddedMWs>,
      MiddlewareReviewInputOutput<AddedMWs>
    > extends true
    ? {
        readonly reviewInput: SRSSchema<{
          input: FlattenObject<
            EnvReviewInputFields<Env, 'input'> &
              MiddlewareReviewInputFields<AddedMWs>
          >
          output: AssignReviewInputOutput<
            EnvReviewInputFields<Env, 'output'>,
            MiddlewareReviewInputOutput<AddedMWs>
          >
        }>
      }
    : [Env] extends [{ readonly reviewInput: infer Schema }]
      ? { readonly reviewInput: Schema }
      : // biome-ignore lint/complexity/noBannedTypes: `unknown` would absorb a union
        {}
  : never

type SchedulerObjectKey = 'card' | 'revlog'

type MiddlewareObjectFields<
  MWs extends readonly AnyMiddleware[],
  Key extends SchedulerObjectKey,
  Mode extends 'input' | 'output' = 'output',
> = MergePart<
  MergeAllObjects<
    Key extends 'card'
      ? MiddlewareCardOf<MWs[number], Mode>
      : MiddlewareRevlogOf<MWs[number], Mode>
  >
>

type SchedulerCoreFieldsFor<
  Key extends SchedulerObjectKey,
  Status extends string,
  G extends number = Grade,
> = Key extends 'card'
  ? SchedulerCoreFields<Status>
  : SchedulerRevlogCoreFields<Status, G>

type MiddlewareScheduleStatus<MWs extends readonly AnyMiddleware[]> =
  MiddlewareStatusOf<MWs[number]>

type ExtendSchedulerObject<
  Env extends BlankSchedulerEnv,
  AddedMWs extends readonly AnyMiddleware[],
  Key extends SchedulerObjectKey,
  Mode extends 'input' | 'output',
> = AssignFields<
  EnvSchemaOf<Env[Key], Mode>,
  Assign<
    MiddlewareObjectFields<AddedMWs, Key, Mode>,
    SchedulerCoreFieldsFor<
      Key,
      Env['scheduleStatus'] | MiddlewareScheduleStatus<AddedMWs>,
      SchedulerEnvGrade<Env>
    >
  >,
  Mode extends 'input' ? 'readonly' : 'mutable'
>

type ChronoObjectFields<
  C extends AnyChrono,
  Key extends SchedulerObjectKey,
> = Key extends 'card' ? ChronoCardOf<C> : ChronoRevlogOf<C>

type SchedulerObjectFields<
  M extends AnyMemoryModel,
  C extends AnyChrono,
  MWs extends readonly AnyMiddleware[],
  Key extends SchedulerObjectKey,
  Mode extends 'input' | 'output' = 'output',
> = Assign<
  Assign<
    Assign<ModelMemoryOf<M>, MergePart<ChronoObjectFields<C, Key>>>,
    MiddlewareObjectFields<MWs, Key, Mode>
  >,
  SchedulerCoreFieldsFor<
    Key,
    ScheduleStatus | MiddlewareScheduleStatus<MWs>,
    ModelGradeOf<M>
  >
>

export type SchedulerCardFields<
  M extends AnyMemoryModel,
  C extends AnyChrono,
  MWs extends readonly AnyMiddleware[],
> = Mutable<SchedulerObjectFields<M, C, MWs, 'card'>>

export type SchedulerRevlogFields<
  M extends AnyMemoryModel,
  C extends AnyChrono,
  MWs extends readonly AnyMiddleware[],
> = Mutable<SchedulerObjectFields<M, C, MWs, 'revlog'>>

export type SchedulerNameOf<M extends AnyMemoryModel> = M extends {
  readonly name: infer Name
}
  ? Extract<Name, string | symbol>
  : never

type ModelRatingsEnv<Env> = Env extends {
  readonly grade: infer G extends number
  readonly rating: infer R extends number
}
  ? { readonly grade: G; readonly rating: R }
  : unknown

/**
 * `ratings` of a custom-scale model and `preview` of a preview subset, if any.
 * `{} &`, as a bare `unknown` would absorb the other members of a model union.
 * Not `EmptyPart`, as hovers would print it.
 * Reads the model env as a `Model` first, as `ModelGradeOf` does.
 */
type SchedulerRatingsEnvFor<
  M extends AnyMemoryModel,
  PreviewGrade extends number,
> = (IsAny<M> extends true
  ? unknown
  : M extends Model<infer Env>
    ? {} & ModelRatingsEnv<Env>
    : M extends MemoryModel<infer Env>
      ? {} & ModelRatingsEnv<Env>
      : unknown) &
  ([PreviewGrade] extends [never]
    ? unknown
    : { readonly preview: PreviewGrade })

export type SchedulerEnvFor<
  M extends AnyMemoryModel,
  C extends AnyChrono,
  MWs extends readonly AnyMiddleware[],
  PreviewGrade extends number = never,
> = {
  readonly chrono: ChronoTimeOf<C>
  readonly scheduleStatus: ScheduleStatus | MiddlewareScheduleStatus<MWs>
  readonly config: SRSSchema<{
    input: Prettify<SchedulerConfigInput<M, C, MWs>>
    output: Prettify<SchedulerConfigOutput<M, C, MWs>>
  }>
  readonly cardInitInput: HasAddedKeys<
    MiddlewareCardInitInputFields<MWs, 'input'>,
    MiddlewareCardInitInputFields<MWs, 'output'>
  > extends true
    ? SchedulerCardInitSchema<
        ChronoTimeOf<C>,
        MiddlewareCardInitInputFields<MWs, 'input'>,
        MiddlewareCardInitInputFields<MWs, 'output'>
      >
    : SchedulerCardInitSchema<ChronoTimeOf<C>>
  readonly card: SRSSchema<{
    input: Prettify<Readonly<SchedulerObjectFields<M, C, MWs, 'card', 'input'>>>
    output: Prettify<SchedulerCardFields<M, C, MWs>>
  }>
  readonly revlog: SRSSchema<{
    input: Prettify<
      Readonly<SchedulerObjectFields<M, C, MWs, 'revlog', 'input'>>
    >
    output: Prettify<SchedulerRevlogFields<M, C, MWs>>
  }>
} & SchedulerRatingsEnvFor<M, PreviewGrade> &
  ExtendSchedulerReviewInputEnv<ModelReviewInputEnv<M>, MWs>

export type ExtendSchedulerEnv<
  Env extends BlankSchedulerEnv,
  AddedMWs extends readonly AnyMiddleware[],
> = {
  readonly chrono: Env['chrono']
  readonly scheduleStatus:
    | Env['scheduleStatus']
    | MiddlewareScheduleStatus<AddedMWs>
  readonly config: ExtendSchedulerConfig<Env, AddedMWs>
  readonly cardInitInput: ExtendSchedulerCardInitSchema<Env, AddedMWs>
  readonly card: SRSSchema<{
    input: ExtendSchedulerObject<Env, AddedMWs, 'card', 'input'>
    output: ExtendSchedulerObject<Env, AddedMWs, 'card', 'output'>
  }>
  readonly revlog: SRSSchema<{
    input: ExtendSchedulerObject<Env, AddedMWs, 'revlog', 'input'>
    output: ExtendSchedulerObject<Env, AddedMWs, 'revlog', 'output'>
  }>
} & CarrySchedulerRatingsEnv<Env> &
  ExtendSchedulerReviewInputEnv<Env, AddedMWs>

export type SchedulerCardOf<T extends HasSchema<'card'>> = SchemaOutputOf<
  T,
  'card'
>

export type SchedulerCardInitInputOf<T extends HasSchema<'cardInitInput'>> =
  SchemaInputOf<T, 'cardInitInput'>

/** Review input fields accepted next to the card, grade and forward items. */
export type SchedulerReviewInputOf<T extends HasSchema<'reviewInput'>> =
  SchemaInputOf<T, 'reviewInput'>

export type SchedulerCardInputOf<T extends HasSchema<'card'>> = SchemaInputOf<
  T,
  'card'
>

export type SchedulerRevlogOf<T extends HasSchema<'revlog'>> = SchemaOutputOf<
  T,
  'revlog'
>

export type SchedulerRevlogInputOf<T extends HasSchema<'revlog'>> =
  SchemaInputOf<T, 'revlog'>

export type SchedulerTimeOf<T extends HasSchema<'cardInitInput'>> =
  SchedulerCardInitInputOf<T> extends { readonly now?: infer Time }
    ? Exclude<Time, undefined>
    : never

export type SchedulerStatusOf<T extends HasSchema<'scheduleStatus'>> =
  SchemaOutputOf<T, 'scheduleStatus'>
