/** biome-ignore-all lint/suspicious/noExplicitAny: runtime generic dispatch */

import type { AnyChrono } from '@/chrono/chrono.js'
import type { AnyMiddleware } from '@/middleware/index.js'
import type { AnyMemoryModel } from '@/model/model.js'
import { gradeSchema } from '@/primitives/rating.js'
import { stateSchema } from '@/primitives/state.js'
import { scheduleStatuses } from '@/primitives/status.js'
import { rememberAttachedValue } from '@/schema/attached-value.js'
import {
  type AnySchema,
  assignEnumerableDataFields,
  assignObjectFields,
  defineSchema,
  isObject,
  type SRSSchema,
  type StandardSchemaV1,
} from '@/schema/index.js'
import { reviewInputCoreKeys } from '@/schema/review-input.js'
import { validateSync } from '@/schema/validate-sync.js'
import type {
  SchedulerCoreFields,
  SchedulerRevlogCoreFields,
} from './fields.js'
import type { SchedulerSchema } from './scheduler.js'

export const parsedModelConfigSymbol = Symbol('parsedModelConfig')
export const parsedCardMemoryStateSymbol = Symbol('parsedCardMemoryState')
export const reviewInputOutputsSymbol = Symbol('reviewInputOutputs')

/**
 * Parsed review input fields, frozen, as exposed on `ctx.input`. When several
 * schemas merge, each schema's own output is attached too.
 */
export type ParsedReviewInput = Readonly<Record<string, unknown>> & {
  readonly [reviewInputOutputsSymbol]?: ReadonlyMap<unknown, ParsedReviewInput>
}

export function createSchedulerSchema(ctx: {
  readonly model: AnyMemoryModel
  readonly chrono: AnyChrono
  readonly middlewares: readonly AnyMiddleware[]
  readonly gradeSchema?: SRSSchema<{ input: number; output: number }>
}): SchedulerSchema<any> {
  const { model, chrono, middlewares } = ctx
  const resolvedGradeSchema = ctx.gradeSchema ?? gradeSchema
  const modelConfigSchema = model.schema.config
  const chronoSchema = chrono.schema
  const chronoConfigSchema = chronoSchema.config
  const chronoCardSchema = chronoSchema.card
  const chronoRevlogSchema = chronoSchema.revlog
  const middlewareConfigSchemas: AnySchema[] = []
  const middlewareCardInitInputSchemas: AnySchema[] = []
  const middlewareCardSchemas: AnySchema[] = []
  const middlewareRevlogSchemas: AnySchema[] = []
  // The model schema, then each middleware schema. A reused schema runs once,
  // at its last registration, so later registrations win as chained `use()`
  // types say.
  const reviewInputSchemas = new Set<AnySchema>()
  if (model.schema.reviewInput) reviewInputSchemas.add(model.schema.reviewInput)
  for (const middleware of middlewares) {
    const schema = middleware.schema
    if (!schema) continue
    if (schema.config) middlewareConfigSchemas.push(schema.config)
    if (schema.cardInitInput) {
      middlewareCardInitInputSchemas.push(schema.cardInitInput)
    }
    if (schema.reviewInput) {
      reviewInputSchemas.delete(schema.reviewInput)
      reviewInputSchemas.add(schema.reviewInput)
    }
    if (schema.card) middlewareCardSchemas.push(schema.card)
    if (schema.revlog) middlewareRevlogSchemas.push(schema.revlog)
  }

  const scheduleStatusSchema = defineSchema<string>((value) => {
    if (typeof value !== 'string') {
      return { issues: [{ message: 'Expected scheduleStatus string' }] }
    }

    let isKnownStatus = scheduleStatuses.includes(value as any)
    for (const middleware of middlewares) {
      if (isKnownStatus) break
      isKnownStatus = middleware.scheduleStatus?.includes(value) === true
    }
    if (!isKnownStatus) {
      return { issues: [{ message: 'Expected known scheduleStatus' }] }
    }

    return { value }
  })

  const parseCoreFields = (
    fields: Record<string, unknown>,
    options?: { readonly rating?: boolean }
  ): StandardSchemaV1.Result<
    SchedulerCoreFields | SchedulerRevlogCoreFields<string, number>
  > => {
    const scheduleStatus = validateSync(
      scheduleStatusSchema,
      fields.scheduleStatus
    )
    if (scheduleStatus.issues) return scheduleStatus

    const state = validateSync(stateSchema, fields.state)
    if (state.issues) return state

    if (!options?.rating) {
      return {
        value: { state: state.value, scheduleStatus: scheduleStatus.value },
      }
    }

    const rating = validateSync(resolvedGradeSchema, fields.rating)
    if (rating.issues) return rating

    return {
      value: {
        state: state.value,
        scheduleStatus: scheduleStatus.value,
        rating: rating.value,
      },
    }
  }

  const config = defineSchema<unknown, Record<string, unknown>>((value) => {
    if (!isObject(value)) {
      return { issues: [{ message: 'Expected scheduler config object' }] }
    }

    const modelResult = validateSync(modelConfigSchema, value)
    if (modelResult.issues) return modelResult

    const result: Record<PropertyKey, unknown> = {}
    assignObjectFields(result, modelResult.value)
    if (chronoConfigSchema) {
      const chronoResult = validateSync(chronoConfigSchema, value)
      if (chronoResult.issues) return chronoResult
      assignObjectFields(result, chronoResult.value)
    }

    for (const schema of middlewareConfigSchemas) {
      const middlewareResult = validateSync(schema, value)
      if (middlewareResult.issues) {
        return middlewareResult
      }
      assignObjectFields(result, middlewareResult.value)
    }

    return {
      value: rememberAttachedValue(
        result,
        parsedModelConfigSymbol,
        modelResult.value
      ),
    }
  })

  const cardInitInput = defineSchema<
    unknown,
    {
      readonly input: Record<string, unknown>
      readonly now?: unknown
    }
  >((value) => {
    if (!isObject(value)) {
      return { issues: [{ message: 'Expected card init input object' }] }
    }

    const { now, ...middlewareValue } = value

    let firstMiddlewareFields: Record<string, unknown> | undefined
    let combinedFields: Record<string, unknown> | undefined
    for (const schema of middlewareCardInitInputSchemas) {
      const middlewareResult = validateSync(schema, middlewareValue)
      if (middlewareResult.issues) return middlewareResult
      const fields = middlewareResult.value as Record<string, unknown>
      if (firstMiddlewareFields === undefined) {
        firstMiddlewareFields = fields
        continue
      }
      combinedFields ??= { ...firstMiddlewareFields }
      assignObjectFields(combinedFields, fields)
    }

    return {
      value: { input: combinedFields ?? firstMiddlewareFields ?? {}, now },
    }
  })

  // Each schema reads the whole input and returns only its own fields; a later
  // one replaces only the keys it returns. With several schemas, each output
  // is also kept alone for the model and the handlers of its middleware.
  const reviewInput =
    reviewInputSchemas.size === 0
      ? undefined
      : defineSchema<unknown, ParsedReviewInput>((value) => {
          if (!isObject(value)) {
            return { issues: [{ message: 'Expected review input object' }] }
          }

          const fields: Record<string, unknown> = {}
          const outputs =
            reviewInputSchemas.size > 1
              ? new Map<AnySchema, ParsedReviewInput>()
              : undefined
          for (const schema of reviewInputSchemas) {
            const result = validateSync(schema, value)
            if (result.issues) return result
            assignObjectFields(fields, result.value)
            if (outputs) {
              const own: Record<string, unknown> = {}
              assignObjectFields(own, result.value)
              outputs.set(schema, Object.freeze(own))
            }
          }
          for (const key of reviewInputCoreKeys) {
            if (Object.hasOwn(fields, key)) {
              return {
                issues: [{ message: `Review input cannot define ${key}` }],
              }
            }
          }
          if (outputs) {
            rememberAttachedValue(fields, reviewInputOutputsSymbol, outputs)
          }
          return { value: Object.freeze(fields) }
        })

  const card = defineSchema<unknown, Record<string, unknown>>((value) => {
    if (!isObject(value)) {
      return { issues: [{ message: 'Expected card object' }] }
    }

    const modelResult = validateSync(model.schema.memoryState, value)
    if (modelResult.issues) return modelResult

    const memoryState = modelResult.value as Record<string, unknown>
    const card: Record<string, unknown> = { ...memoryState }

    if (chronoCardSchema) {
      const chronoCard = validateSync(chronoCardSchema, value)
      if (chronoCard.issues) return chronoCard
      assignEnumerableDataFields(card, chronoCard.value)
    }

    const coreFields = parseCoreFields(value)
    if (coreFields.issues) return coreFields
    // Explicitly inject scheduler core fields into the parsed card.
    card.state = coreFields.value.state
    card.scheduleStatus = coreFields.value.scheduleStatus

    for (const schema of middlewareCardSchemas) {
      const middlewareCard = validateSync(schema, value)
      if (middlewareCard.issues) return middlewareCard
      assignEnumerableDataFields(card, middlewareCard.value)
    }

    return {
      value: rememberAttachedValue(
        card,
        parsedCardMemoryStateSymbol,
        memoryState
      ),
    }
  })

  const revlog = defineSchema<unknown, Record<string, unknown>>((value) => {
    if (!isObject(value)) {
      return { issues: [{ message: 'Expected revlog object' }] }
    }

    const modelResult = validateSync(model.schema.memoryState, value)
    if (modelResult.issues) return modelResult

    // Reuse the parsed memory state for revlog hot paths to avoid another allocation.
    const result = modelResult.value as Record<string, unknown>

    if (chronoRevlogSchema) {
      const chronoRevlog = validateSync(chronoRevlogSchema, value)
      if (chronoRevlog.issues) return chronoRevlog
      assignEnumerableDataFields(result, chronoRevlog.value)
    }

    const coreFields = parseCoreFields(value, {
      rating: true,
    }) as StandardSchemaV1.Result<SchedulerRevlogCoreFields<string, number>>
    if (coreFields.issues) return coreFields
    // Explicitly inject scheduler core fields into the parsed revlog.
    result.scheduleStatus = coreFields.value.scheduleStatus
    result.rating = coreFields.value.rating
    result.state = coreFields.value.state

    for (const schema of middlewareRevlogSchemas) {
      const middlewareRevlog = validateSync(schema, value)
      if (middlewareRevlog.issues) return middlewareRevlog
      assignEnumerableDataFields(result, middlewareRevlog.value)
    }

    return { value: result }
  })

  return {
    config,
    cardInitInput,
    reviewInput,
    card,
    revlog,
    scheduleStatus: scheduleStatusSchema,
  }
}
