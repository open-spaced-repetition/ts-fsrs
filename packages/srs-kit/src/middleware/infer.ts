/** biome-ignore-all lint/suspicious/noExplicitAny: type-level widening for AnyMiddleware */

import type {
  SchedulerCoreFields,
  SchedulerRevlogCoreFields,
} from '@/scheduler/fields.js'
import type {
  AnyObjectSchema,
  AnySchema,
  Assign,
  EmptyPart,
  IntersectAssign,
  IsAny,
  Mutable,
  Prettify,
  SchemaInput,
  SchemaOutput,
} from '@/schema/index.js'
import type { Middleware } from './middleware.js'

export type MiddlewareEnv = {
  readonly config?: AnySchema
  readonly cardInitInput?: AnyObjectSchema
  readonly reviewInput?: AnyObjectSchema
  readonly card?: AnyObjectSchema
  readonly revlog?: AnyObjectSchema
  readonly scheduleStatus?: string
}

export type MiddlewareSchemaOf<
  Env extends MiddlewareEnv,
  Key extends keyof MiddlewareEnv,
  Schema extends AnySchema,
> = Extract<Env[Key], Schema>

type MiddlewareSchemaResolveOf<
  Env extends MiddlewareEnv,
  Key extends keyof MiddlewareEnv,
  Schema extends AnySchema,
  Mode extends 'input' | 'output' = 'output',
> = [MiddlewareSchemaOf<Env, Key, Schema>] extends [never]
  ? EmptyPart
  : Mode extends 'input'
    ? SchemaInput<MiddlewareSchemaOf<Env, Key, Schema>>
    : SchemaOutput<MiddlewareSchemaOf<Env, Key, Schema>>

export type MiddlewareConfigOf<Env extends MiddlewareEnv> =
  MiddlewareSchemaResolveOf<Env, 'config', AnySchema>

export type MiddlewareCardInitInputOf<
  Env extends MiddlewareEnv,
  Mode extends 'input' | 'output' = 'output',
> = MiddlewareSchemaResolveOf<Env, 'cardInitInput', AnyObjectSchema, Mode>

export type MiddlewareReviewInputOf<
  Env extends MiddlewareEnv,
  Mode extends 'input' | 'output' = 'output',
> = MiddlewareSchemaResolveOf<Env, 'reviewInput', AnyObjectSchema, Mode>

/**
 * The declared review input fields on `ctx.input`; adds nothing when the
 * middleware declares none.
 */
export type MiddlewareContextReviewInput<Env extends MiddlewareEnv> =
  ContextReviewInputFields<MiddlewareReviewInputOf<Env>>

// `any` and field-less outputs add nothing to `ctx.input`.
type ContextReviewInputFields<Fields> = [keyof Fields] extends [never]
  ? unknown
  : IsAny<Fields> extends true
    ? unknown
    : Readonly<Fields>

export type MiddlewareRuntimeConfig = Readonly<Record<PropertyKey, unknown>>

export type MiddlewareContextConfig<Env extends MiddlewareEnv> =
  MiddlewareRuntimeConfig &
    Readonly<
      Assign<
        MiddlewareConfigOf<Env>,
        {
          readonly chrono: unknown
        }
      >
    >

export type MiddlewareContextObjectOf<
  Env extends MiddlewareEnv,
  Key extends 'card' | 'revlog',
> = Prettify<
  Assign<
    MiddlewareSchemaResolveOf<Env, Key, AnyObjectSchema>,
    Key extends 'card' ? SchedulerCoreFields : SchedulerRevlogCoreFields
  >
>

export type MiddlewareResultObjectOf<
  Env extends MiddlewareEnv,
  Key extends 'card' | 'revlog',
> = Prettify<
  Partial<Mutable<MiddlewareContextObjectOf<Env, Key>>> &
    Record<string, unknown>
>

type MiddlewareObjectOf<
  TMiddleware,
  Key extends 'card' | 'revlog',
  Mode extends 'input' | 'output' = 'output',
> =
  TMiddleware extends Middleware<any, infer Env>
    ? Mode extends 'input'
      ? IntersectAssign<
          MiddlewareSchemaResolveOf<Env, Key, AnyObjectSchema, 'input'>,
          Partial<
            MiddlewareSchemaResolveOf<Env, Key, AnyObjectSchema, 'output'>
          >
        >
      : MiddlewareSchemaResolveOf<Env, Key, AnyObjectSchema, 'output'>
    : never

export type MiddlewareCardOf<
  TMiddleware,
  Mode extends 'input' | 'output' = 'output',
> = MiddlewareObjectOf<TMiddleware, 'card', Mode>

export type MiddlewareRevlogOf<
  TMiddleware,
  Mode extends 'input' | 'output' = 'output',
> = MiddlewareObjectOf<TMiddleware, 'revlog', Mode>

export type MiddlewareCardInitInputResolveOf<
  TMiddleware,
  Mode extends 'input' | 'output' = 'output',
> =
  TMiddleware extends Middleware<any, infer Env>
    ? MiddlewareCardInitInputOf<Env, Mode>
    : never

export type MiddlewareReviewInputResolveOf<
  TMiddleware,
  Mode extends 'input' | 'output' = 'output',
> =
  TMiddleware extends Middleware<any, infer Env>
    ? MiddlewareReviewInputOf<Env, Mode>
    : never

export type MiddlewareConfigResolveOf<
  TMiddleware,
  Mode extends 'input' | 'output' = 'output',
> =
  TMiddleware extends Middleware<any, infer Env>
    ? MiddlewareSchemaResolveOf<Env, 'config', AnySchema, Mode>
    : never

export type MiddlewareStatusOf<TMiddleware> =
  TMiddleware extends Middleware<any, infer Env>
    ? Env extends { readonly scheduleStatus: infer Status extends string }
      ? Status
      : never
    : never
