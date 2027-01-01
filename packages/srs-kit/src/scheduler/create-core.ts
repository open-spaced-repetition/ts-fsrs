/** biome-ignore-all lint/suspicious/noExplicitAny: runtime generic dispatch */

import type { AnyChrono } from '@/chrono/chrono.js'
import type { AnyMiddleware } from '@/middleware/index.js'
import type {
  AnyMemoryModel,
  AnyModel,
  AnyModelCore,
  MemoryModelCore,
} from '@/model/model.js'
import { getAttachedValue } from '@/schema/attached-value.js'
import { parse, SRSOperationError } from '@/schema/index.js'
import { MemoryScheduler, type SchedulerContext } from './base.js'
import { IntervalScheduler } from './interval-scheduler.js'
import type { SchedulerRatings } from './ratings.js'
import type {
  AnyMemorySchedulerCore,
  SchedulerDefaultValue,
  SchedulerSchema,
} from './scheduler.js'
import { parsedModelConfigSymbol } from './scheduler-schema.js'

/** Whether a model core also solves `nextInterval`. */
function solvesInterval(core: MemoryModelCore<any>): core is AnyModelCore {
  return 'nextInterval' in core && typeof core.nextInterval === 'function'
}

/**
 * Creates the model and the chronology from the config, then the scheduler the
 * model asks for: one with `nextInterval` only when the model solves it.
 */
export function createCore(ctx: {
  readonly model: AnyMemoryModel
  readonly chrono: AnyChrono
  readonly ratings?: SchedulerRatings
  readonly schema: SchedulerSchema<any>
  readonly defaultValue: SchedulerDefaultValue<any>
  readonly middlewares?: readonly AnyMiddleware[]
  readonly config: unknown
}): AnyMemorySchedulerCore {
  const { model, chrono, ratings, schema, defaultValue, middlewares } = ctx
  const config = parse(schema.config, ctx.config)
  const modelCore = model.create({
    config: getAttachedValue(config, parsedModelConfigSymbol),
    bypass: true,
  })
  const parts: SchedulerContext<any, AnyMemoryModel, AnyChrono> = {
    definition: Object.freeze({ model, chrono }),
    config,
    model: modelCore,
    chrono: Reflect.apply(chrono.create, chrono, [{ config }]),
    ratings,
    schema,
    defaultValue,
    middlewares,
  }

  if (solvesInterval(modelCore)) {
    // A core that solves was created by a `Model`.
    return new IntervalScheduler(
      parts as SchedulerContext<any, AnyModel, AnyChrono>
    )
  }
  if (chrono.timeBasis !== 'reviewed') {
    throw new SRSOperationError(
      `Model ${String(model.name)} defines no nextInterval, which a chrono with a scheduled time basis needs`
    )
  }
  return new MemoryScheduler(parts)
}
