import type { AnyChrono } from '@/chrono/chrono.js'
import type { AnyModel } from '@/model/model.js'
import {
  type ParsedReviewInput,
  parsedCardMemoryStateSymbol,
} from '@/scheduler/scheduler-schema.js'
import { getAttachedValue } from '@/schema/attached-value.js'
import {
  assignEnumerableDataFields,
  desiredRetentionSchema,
  elapsedDaysSchema,
  parse,
  runMiddlewares,
  scheduledDaysSchema,
} from '@/schema/index.js'
import {
  MemoryScheduler,
  type NextIntervalMiddlewareOperationContext,
} from './base.js'
import type {
  BlankSchedulerEnv,
  SchedulerCore,
  SchedulerCoreEnv,
  SchedulerCoreInputGrade,
  SchedulerNextIntervalContext,
} from './scheduler.js'

/** The scheduler of a model that solves `nextInterval`: it can query it too. */
export class IntervalScheduler<
    Env extends BlankSchedulerEnv,
    M extends AnyModel,
    C extends AnyChrono,
  >
  extends MemoryScheduler<Env, M, C>
  implements
    SchedulerCore<
      SchedulerCoreEnv<Env>,
      ReturnType<M['create']>,
      ReturnType<C['create']>
    >
{
  // An own property, as the other calls are, so that it can be destructured.
  nextInterval = (
    memoryState: Parameters<ReturnType<M['create']>['nextInterval']>[0],
    desiredRetention: number,
    context: SchedulerNextIntervalContext<
      SchedulerCoreEnv<Env>['card']['input'],
      SchedulerCoreInputGrade<SchedulerCoreEnv<Env>>
    >
  ): number => {
    const grade = parse(this.ratings.gradeSchema, context.grade)
    const elapsedDays = parse(elapsedDaysSchema, context.elapsedDays)
    const retention = parse(desiredRetentionSchema, desiredRetention)
    const fields = this.parseReviewInput(context)
    const card = Object.freeze(
      parse(this.schema.card, context.card)
    ) as Readonly<SchedulerCoreEnv<Env>['card']['output']>
    const _memoryState = getAttachedValue<
      typeof parsedCardMemoryStateSymbol,
      Record<string, unknown>
    >(card, parsedCardMemoryStateSymbol)
    if (!_memoryState) {
      throw new Error('Parsed scheduler card is missing model memory state')
    }
    const nextMemoryState = parse(
      this.definition.model.schema.memoryState,
      memoryState
    ) as Record<string, unknown>
    const candidate = this.createCandidate(
      _memoryState,
      elapsedDays,
      fields,
      undefined,
      [grade, nextMemoryState],
      retention
    )
    const createInput = (extra: ParsedReviewInput | undefined) =>
      Object.freeze(
        assignEnumerableDataFields(
          { card, grade, desiredRetention: retention },
          extra
        )
      )
    const ctx: NextIntervalMiddlewareOperationContext<Env> = {
      instance: this,
      config: this.config,
      input: createInput(fields),
      elapsedDays,
      scheduledDays: undefined,
      candidate,
    }
    const handlers = this.scopeHandlers(
      this.nextIntervalHandlers,
      this.nextIntervalInputSchemas,
      ctx,
      fields,
      createInput
    )
    runMiddlewares(handlers, ctx, (ctx) => {
      const memoryState = ctx.candidate.step(ctx.input.grade)
      ctx.scheduledDays ??= ctx.candidate.nextInterval(
        memoryState,
        parse(
          desiredRetentionSchema,
          ctx.candidate.desiredRetention[ctx.input.grade]
        )
      )
    })
    return parse(scheduledDaysSchema, ctx.scheduledDays)
  }

  protected override solveInterval(
    memoryState: Readonly<Record<string, unknown>>,
    desiredRetention: number
  ): number {
    return this.model.nextInterval(memoryState, desiredRetention)
  }
}
