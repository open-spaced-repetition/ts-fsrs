import type { AnyChrono } from '@/chrono/chrono.js'
import type { AnyMiddleware } from '@/middleware/index.js'
import { schedulerIntervalMiddleware } from '@/middleware/interval/middleware.js'
import type {
  AnyMemoryModel,
  AnyModel,
  MemoryModel,
  Model,
} from '@/model/model.js'
import type { Grade } from '@/primitives/rating.js'
import { defaultRatingScale } from '@/primitives/rating-scale.js'
import type { IsAny, Prettify } from '@/schema/index.js'
import { SRSOperationError } from '@/schema/index.js'
import { BaseScheduler } from './base.js'
import { createSchedulerDefaultValue } from './default-value.js'
import type { SchedulerEnvFor, SchedulerNameOf } from './infer.js'
import { createSchedulerRatings } from './ratings.js'
import type { CustomScheduler, SchedulerCreate } from './scheduler.js'
import { createSchedulerSchema } from './scheduler-schema.js'

type GradeSignature<Env> =
  IsAny<Env> extends true
    ? (grade: number) => void
    : Env extends { readonly grade: infer G extends number }
      ? (grade: G) => void
      : (grade: Grade) => void

// Reads the model env as a `Model` first, as `ModelGradeOf` does.
type CommonModelGrade<M extends AnyMemoryModel> = (
  M extends Model<infer Env>
    ? GradeSignature<Env>
    : M extends MemoryModel<infer Env>
      ? GradeSignature<Env>
      : never
) extends (grade: infer G extends number) => void
  ? G
  : never

type DefineSchedulerInput<M extends AnyMemoryModel, C extends AnyChrono> = {
  readonly model: M
  readonly chrono: C
  readonly preview?:
    | { readonly grades: readonly CommonModelGrade<M>[] }
    | undefined
}

type PreviewGradeOfDefinition<Definition> = [Definition] extends [
  {
    readonly preview: {
      readonly grades: readonly (infer G extends number)[]
    }
  },
]
  ? G
  : never

// The models a chrono takes: scheduling a due time needs `nextInterval`.
type ModelFor<C extends AnyChrono> = [C] extends [
  { readonly timeBasis: 'reviewed' },
]
  ? AnyMemoryModel
  : AnyModel

type InitialSchedulerEnv<
  M extends AnyMemoryModel,
  C extends AnyChrono,
  PreviewGrade extends number = never,
> = Prettify<SchedulerEnvFor<M, C, readonly [], PreviewGrade>>

type MiddlewareNode = {
  readonly parent: MiddlewareNode | undefined
  readonly middleware: AnyMiddleware
  readonly length: number
}

const emptyMiddlewares: readonly AnyMiddleware[] = []

/** Lists the registered middleware in order, then `innermost` when given. */
function flattenMiddlewares(
  node: MiddlewareNode | undefined,
  innermost?: AnyMiddleware
): readonly AnyMiddleware[] {
  if (!node && !innermost) {
    return emptyMiddlewares
  }

  const registeredCount = node?.length ?? 0
  const middlewares = new Array<AnyMiddleware>(
    innermost ? registeredCount + 1 : registeredCount
  )
  if (innermost) {
    middlewares[registeredCount] = innermost
  }
  let index = registeredCount
  for (
    let current: MiddlewareNode | undefined = node;
    current;
    current = current.parent
  ) {
    middlewares[--index] = current.middleware
  }

  return middlewares
}

/**
 * Builds a definition's middleware list for its chronology's time basis: an
 * innermost interval solver, or none of the interval policies.
 */
function assembleMiddlewares(
  chrono: AnyChrono,
  node: MiddlewareNode | undefined
): readonly AnyMiddleware[] {
  if (chrono.timeBasis !== 'reviewed') {
    return flattenMiddlewares(node, schedulerIntervalMiddleware)
  }

  const registered = flattenMiddlewares(node)
  for (const middleware of registered) {
    if (middleware.requiresInterval || middleware.handlers?.nextInterval) {
      throw new SRSOperationError(
        `Middleware ${String(middleware.name)} needs a scheduled interval, which a chrono with a reviewed time basis does not solve`
      )
    }
  }
  return registered
}

// ============
// defineScheduler
// ============

/**
 * A chrono that schedules a due time needs a model that solves `nextInterval`.
 * A chrono with a `reviewed` time basis takes any memory model.
 */
export function defineScheduler<
  const M extends ModelFor<C>,
  const C extends AnyChrono,
  const Definition extends DefineSchedulerInput<M, C> = DefineSchedulerInput<
    M,
    C
  >,
>(
  definition: Definition & DefineSchedulerInput<M, C>
): CustomScheduler<
  SchedulerNameOf<M>,
  InitialSchedulerEnv<M, C, PreviewGradeOfDefinition<Definition>>,
  M,
  C
> {
  const { model, chrono, preview } = definition
  const ratings = createSchedulerRatings(
    model.ratings ?? defaultRatingScale,
    preview
  )

  function build(node?: MiddlewareNode): object {
    let middlewares: readonly AnyMiddleware[] | undefined
    let defaultValue: ReturnType<typeof createSchedulerDefaultValue> | undefined
    let schedulerSchema: ReturnType<typeof createSchedulerSchema> | undefined
    let initialized = false

    const getMiddlewares = () => {
      middlewares ??= assembleMiddlewares(chrono, node)
      return middlewares
    }

    const scheduler = {
      name: model.name,
      modelDef: model,
      chronoDef: chrono,
      get defaultValue() {
        defaultValue ??= createSchedulerDefaultValue({
          model,
          chrono,
          middlewares: getMiddlewares(),
        })
        return defaultValue
      },
      get schema() {
        schedulerSchema ??= createSchedulerSchema({
          model,
          chrono,
          middlewares: getMiddlewares(),
          gradeSchema: ratings.gradeSchema,
        })
        return schedulerSchema
      },
      create(ctx: Parameters<SchedulerCreate<InitialSchedulerEnv<M, C>>>[0]) {
        if (!initialized) {
          schedulerSchema = scheduler.schema
          defaultValue = scheduler.defaultValue
          initialized = true
        }

        // biome-ignore lint/suspicious/noExplicitAny: runtime Env avoids TS7 TS2590
        return new BaseScheduler<any, M, C>({
          model,
          chrono,
          ratings,
          schema: schedulerSchema!,
          defaultValue: defaultValue!,
          middlewares: middlewares!,
          config: ctx.config,
        })
      },
      use(...added: AnyMiddleware[]): object {
        if (added.length === 0) {
          return scheduler
        }

        let child = node
        let length = node?.length ?? 0
        for (const middleware of added) {
          child = {
            parent: child,
            middleware,
            length: ++length,
          }
        }
        return build(child)
      },
    } satisfies Record<keyof CustomScheduler, unknown>

    return scheduler
  }

  return build() as never
}
