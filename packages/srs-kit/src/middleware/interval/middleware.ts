import { desiredRetentionSchema, parse } from '@/schema/index.js'
import { defineMiddleware } from '../middleware.js'

/**
 * Solves the next interval for the reviewed grade unless an outer middleware
 * already set one. `defineScheduler` appends it innermost for chronologies
 * that schedule a next time, so registered interval policies run around it.
 */
export const schedulerIntervalMiddleware = defineMiddleware({
  name: Symbol('srs-kit.interval'),
  handlers: {
    review(ctx, next) {
      const memoryState = ctx.candidate.step(ctx.input.grade)
      ctx.scheduledDays ??= ctx.candidate.nextInterval(
        memoryState,
        parse(
          desiredRetentionSchema,
          ctx.candidate.desiredRetention[ctx.input.grade]
        )
      )
      next()
    },
  },
})
