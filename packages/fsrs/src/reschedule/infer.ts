import type {
  AnyMemorySchedulerCore,
  AnySchema,
  FlattenObject,
  ForwardItem,
  Grade,
  IsAny,
  IsSameType,
  Prettify,
  Rating,
  SchemaInput,
} from '@open-spaced-repetition/srs-kit'

export type MemoryStateOf<Scheduler extends AnyMemorySchedulerCore> =
  ReturnType<Scheduler['model']['step']>

/** The model's `forward` result, with array results made mutable. */
export type MemoryStatesOf<Scheduler extends AnyMemorySchedulerCore> =
  ReturnType<Scheduler['model']['forward']> extends readonly (infer State)[]
    ? State[]
    : ReturnType<Scheduler['model']['forward']>

export type TimeOf<Scheduler extends AnyMemorySchedulerCore> = ReturnType<
  Scheduler['chrono']['now']
>

export type CardOf<Scheduler extends AnyMemorySchedulerCore> = Parameters<
  Scheduler['review']
>[0]['card']

export type RatingOf<Scheduler extends AnyMemorySchedulerCore> = SchemaInput<
  Scheduler['ratings']['ratingSchema']
>

export type GradeOf<Scheduler extends AnyMemorySchedulerCore> =
  Scheduler['ratings']['grades'][number]

export type ScheduleResultOf<Scheduler extends AnyMemorySchedulerCore> =
  ReturnType<Scheduler['forward']>[number]

type ForwardItemOf<Scheduler extends AnyMemorySchedulerCore> = Parameters<
  Scheduler['forward']
>[0]['history'][number]

type ForwardItemKey = keyof ForwardItem<unknown>

type KeysOfEach<Item> = Item extends unknown ? keyof Item : never

// Unlike `Omit`, keeps every member of a union.
type ReviewInputFields<Item> = {
  [Key in keyof Item as Exclude<Key, ForwardItemKey>]: Item[Key]
} & {}

// Any core of a union may run, so their fields intersect; one parameter per
// core keeps a core's own union input whole.
type IntersectCoreInputs<Scheduler extends AnyMemorySchedulerCore> = (
  Scheduler extends unknown
    ? (input: ReviewInputFields<ForwardItemOf<Scheduler>>) => void
    : never
) extends (input: infer Input) => void
  ? Input
  : never

/**
 * Review input fields of each scheduler history item; none add nothing, which
 * is also the branch TypeScript checks in functions generic over the scheduler.
 */
export type ReviewInputOf<Scheduler extends AnyMemorySchedulerCore> =
  IsSameType<KeysOfEach<ForwardItemOf<Scheduler>>, ForwardItemKey> extends false
    ? FlattenObject<IntersectCoreInputs<Scheduler>>
    : unknown

// Inputs of a model or core union intersect; one parameter per schema keeps a
// schema's own union input whole. No schema gives `unknown`, as does the `any`
// schema of a core that keeps no concrete model.
type IntersectSchemaInputs<Schema> = (
  Schema extends AnySchema
    ? (
        input: IsAny<SchemaInput<Schema>> extends true
          ? unknown
          : SchemaInput<Schema>
      ) => void
    : never
) extends (input: infer Input) => void
  ? Input
  : never

type ModelReviewInputFieldsOf<Scheduler extends AnyMemorySchedulerCore> =
  IntersectSchemaInputs<
    NonNullable<Scheduler['definition']['model']['schema']['reviewInput']>
  >

/** Review input fields of the model, the only ones replay reads. */
export type ModelReviewInputOf<Scheduler extends AnyMemorySchedulerCore> =
  IsSameType<unknown, ModelReviewInputFieldsOf<Scheduler>> extends false
    ? ModelReviewInputFieldsOf<Scheduler>
    : unknown

// The default branch spells out `Rating` so hovers keep the alias name.
type RescheduleRatingField<R extends number> =
  IsSameType<R, Rating> extends true
    ? { readonly rating: Rating }
    : { readonly rating: R }

/**
 * A review the scheduler can replay, widened to accept manual ratings so they
 * can be filtered out instead of rejected, with its review input `Fields`.
 */
export type RescheduleReview<
  Time,
  R extends number = Rating,
  Fields = unknown,
> = Omit<ForwardItem<Time>, 'rating'> & RescheduleRatingField<R> & Fields

export type NonManualReview<Time, G extends number = Grade> = ForwardItem<
  Time,
  G
>

export interface ReplayInput<
  MemoryState extends object,
  Time,
  R extends number = Rating,
  Fields = unknown,
> {
  readonly history: readonly RescheduleReview<Time, R, Fields>[]
  readonly initialState?: Readonly<MemoryState> | null
}

export interface RescheduleInput<
  Card,
  Time,
  R extends number = Rating,
  Fields = unknown,
> {
  readonly history: readonly RescheduleReview<Time, R, Fields>[]
  readonly initialCard?: Card
}

export interface RescheduleOptions {
  /**
   * Sorts the review history by `reviewTime` in ascending order before
   * replaying it. Disable it when the history is already sorted.
   *
   * Reviews are ordered through the chronology's optional `compare` operation.
   * When it is omitted, the input order is preserved and the history must
   * already be sorted.
   *
   * @default true
   */
  readonly sortHistory?: boolean
}

export interface ReplayResult<
  MemoryState extends object,
  MemoryStates = MemoryState[],
> {
  readonly memoryState: MemoryState
  readonly memoryStates: MemoryStates
}

/**
 * Array results yield their last memory state. Other results are packed typed
 * arrays with one fixed-width row per review; `memoryState` is a view of the
 * last row, sharing the buffer of `memoryStates`.
 */
export type ReplayResultOf<Scheduler extends AnyMemorySchedulerCore> =
  ReplayResult<
    MemoryStatesOf<Scheduler> extends readonly unknown[]
      ? MemoryStateOf<Scheduler>
      : Extract<MemoryStatesOf<Scheduler>, object>,
    MemoryStatesOf<Scheduler>
  >

export type RescheduleResult<Scheduler extends AnyMemorySchedulerCore> =
  Prettify<{
    readonly results: Prettify<ScheduleResultOf<Scheduler>>[]
    readonly card: ScheduleResultOf<Scheduler>['card']
  }>
