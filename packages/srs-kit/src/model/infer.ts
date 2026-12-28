import type { Grade, Rating } from '@/primitives/rating.js'
import type {
  HasSchema,
  IsAny,
  SchemaInputOf,
  SchemaOutputOf,
} from '@/schema/index.js'
import type { AnyMemoryModel, MemoryModel, Model } from './model.js'

export type ModelConfigInputOf<T extends HasSchema<'config'>> = SchemaInputOf<
  T,
  'config'
>

export type ModelConfigOf<T extends HasSchema<'config'>> = SchemaOutputOf<
  T,
  'config'
>

export type ModelMemoryOf<T extends HasSchema<'memoryState'>> = SchemaOutputOf<
  T,
  'memoryState'
>

/** The `forward` result type; defaults to `readonly ModelMemoryOf<T>[]`. */
export type ModelForwardOf<T extends AnyMemoryModel> = ReturnType<
  ReturnType<T['create']>['forward']
>

// A model that solves is matched as a `Model` first: read through
// `MemoryModel`, its env would be inferred member by member.
type ModelEnvValue<
  T extends AnyMemoryModel,
  Key extends 'grade' | 'rating',
  Default,
> =
  IsAny<T> extends true
    ? number
    : T extends Model<infer Env>
      ? EnvValue<Env, Key, Default>
      : T extends MemoryModel<infer Env>
        ? EnvValue<Env, Key, Default>
        : Default

type EnvValue<Env, Key extends 'grade' | 'rating', Default> =
  IsAny<Env> extends true
    ? number
    : Env extends { readonly [K in Key]: infer Value extends number }
      ? Value
      : Default

/** Union of all rating values (grades and manual) supported by the model. */
export type ModelRatingOf<T extends AnyMemoryModel> = ModelEnvValue<
  T,
  'rating',
  Rating
>

/** Union of all non-manual grade values supported by the model. */
export type ModelGradeOf<T extends AnyMemoryModel> = ModelEnvValue<
  T,
  'grade',
  Grade
>
