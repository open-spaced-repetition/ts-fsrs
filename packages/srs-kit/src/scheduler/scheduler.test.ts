import type { AnyChrono } from '@/chrono/chrono.js'
import { numericChrono } from '@/chrono/presets/numeric/chrono.js'
import {
  type AnyMiddleware,
  defineMiddleware,
  schedulerStatsMiddleware,
} from '@/middleware/index.js'
import type { AnyModel, BlankModelCoreEnv, ModelCore } from '@/model/index.js'
import { SM2_DEFAULT_WEIGHTS, SM2Model } from '@/model/sm2.test.js'
import type { Grade } from '@/primitives/rating.js'
import { defineSchema, isObject } from '@/schema/index.js'
import {
  defineStringFieldOutputSchema,
  defineStringFieldSchema,
} from '@/schema/string-field.test.js'
import { defineScheduler } from './define-scheduler.js'
import type {
  BlankSchedulerCoreEnv,
  BlankSchedulerEnv,
  CustomScheduler,
  SchedulerCore,
} from './scheduler.js'

export const createSM2NumericScheduler = () =>
  defineScheduler({
    model: SM2Model,
    chrono: numericChrono,
  })

export const config = {
  weights: SM2_DEFAULT_WEIGHTS,
}

export const sourceConfigSchema = defineStringFieldSchema({
  field: 'source',
  message: 'Expected source config',
})

export function defineStringFieldConfigSchema<const Field extends string>(
  field: Field
) {
  return defineStringFieldSchema({
    field,
    message: `Expected ${field} config`,
  })
}

export const sourceCardSchema = defineStringFieldOutputSchema({
  field: 'source',
  message: 'Expected source card field',
})

export const sourceCardInitInputSchema = defineSchema<{
  readonly source?: string
}>((value) => {
  if (!isObject(value)) {
    return { issues: [{ message: 'Expected source card init input' }] }
  }
  if (value.source === undefined) return { value: {} }
  return typeof value.source === 'string'
    ? { value: { source: value.source } }
    : { issues: [{ message: 'Expected source card init input' }] }
})

export const auditRevlogSchema = defineStringFieldOutputSchema({
  field: 'audit',
  message: 'Expected audit revlog field',
})

export const sourceMiddlewareName = 'sourceMiddleware'
export const statusMiddlewareName = Symbol('statusMiddleware')

export const sourceMiddleware = defineMiddleware({
  name: sourceMiddlewareName,
  schema: {
    config: sourceConfigSchema,
    cardInitInput: sourceCardInitInputSchema,
    card: sourceCardSchema,
    revlog: auditRevlogSchema,
  },
  defaultValue: {
    card(ctx) {
      return {
        source:
          ctx.operation === 'newCard'
            ? (ctx.input.source ?? ctx.config.source)
            : ctx.config.source,
      }
    },
    revlog(ctx) {
      return { audit: ctx.config.source }
    },
  },
  handlers: {
    review(ctx, next) {
      next()
      ctx.result.card.source = ctx.config.source
      ctx.result.revlog.audit = ctx.config.source
    },
    rollback(ctx, next) {
      next()
      ctx.result.card.source = ctx.config.source
    },
  },
})

export const statusMiddleware = defineMiddleware({
  name: statusMiddlewareName,
  scheduleStatus: ['suspend', 'buried'],
})

// Generic callers without return types, read by the declaration test.
export const coreOfEnv = <Env extends BlankSchedulerEnv>(
  scheduler: CustomScheduler<string, Env>
) => scheduler.create(null as never)

export const reviewWith = <Env extends BlankSchedulerCoreEnv>(
  core: SchedulerCore<Env>,
  card: Env['card']['input'],
  grade: Grade
) => core.review({ card, grade })

export const stepWith = <Env extends BlankModelCoreEnv>(
  core: ModelCore<Env>,
  memoryState: Env['memoryState']
) => core.step({ memoryState, rating: 3 as never, elapsedDays: 1 })

export const partsOfEnv = <Env extends BlankSchedulerEnv>(
  scheduler: CustomScheduler<string, Env>
) => ({
  scheduler: scheduler.use(schedulerStatsMiddleware),
  card: scheduler.create(null as never).newCard(null as never),
})

export function partsOfModel<M extends AnyModel>(model: M) {
  const scheduler = defineScheduler({ model, chrono: numericChrono })
  const core = scheduler.create(null as never)
  return {
    scheduler: scheduler.use(schedulerStatsMiddleware),
    core,
    card: core.newCard(null as never),
    grades: core.ratings.grades,
  }
}

export function cardsOfChrono<C extends AnyChrono>(chrono: C) {
  const scheduler = defineScheduler({ model: SM2Model, chrono })
  const core = scheduler.create(null as never)
  const deckMiddleware = defineMiddleware({
    name: 'deckMiddleware',
    schema: {
      cardInitInput: defineSchema<{ readonly deck: string }>(null as never),
    },
  })
  return {
    newCard: core.newCard(null as never),
    requiredInputCard: scheduler
      .use(deckMiddleware)
      .create(null as never)
      .newCard(null as never),
    defaultCard: scheduler.defaultValue.newCard(null as never, null as never),
    forgotten: core.forget(null as never),
    rolledBack: core.rollback(null as never),
  }
}

export const cardOfMiddleware = <MW extends AnyMiddleware>(middleware: MW) =>
  createSM2NumericScheduler()
    .use(middleware)
    .create(null as never)
    .newCard(null as never)
