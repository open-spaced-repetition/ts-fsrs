import type { StandardSchemaV1 } from '@vendor/standard-schema.js'
import type { Prettify } from '@/schema/index.js'
import type { AnySchema, SchemaOutput, SRSSchema } from './standard.js'
import { validateSync } from './validate-sync.js'

export function defineSchema<Input, Output = Input>(
  validate: (value: unknown) => StandardSchemaV1.Result<Output>
): SRSSchema<{ input: Prettify<Input>; output: Prettify<Output> }> {
  return {
    '~standard': {
      version: 1,
      vendor: '@open-spaced-repetition/srs-kit',
      validate,
    },
    parse(input) {
      const result = validate(input)
      if (result.issues) {
        throw new SRSSchemaError(result.issues)
      }
      return result.value
    },
    safeParse(input) {
      const result = validate(input)
      if (result.issues) {
        return { success: false, issues: result.issues }
      }
      return { success: true, data: result.value }
    },
  } as SRSSchema<{ input: Prettify<Input>; output: Prettify<Output> }>
}

export function parse<S extends AnySchema>(
  schema: S,
  input: unknown
): SchemaOutput<S> {
  const result = validateSync(schema, input)
  if (result.issues) {
    throw new SRSSchemaError(result.issues)
  }
  return result.value
}

export class SRSSchemaError extends Error {
  readonly issues: ReadonlyArray<StandardSchemaV1.Issue>

  constructor(issues: ReadonlyArray<StandardSchemaV1.Issue>) {
    super(issues.map((issue) => issue.message).join('\n'))
    this.name = 'SRSSchemaError'
    this.issues = issues
    Error?.captureStackTrace?.(this, SRSSchemaError)
  }
}

/** Thrown when an API is used in a way it does not support. */
export class SRSOperationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SRSOperationError'
    Error?.captureStackTrace?.(this, SRSOperationError)
  }
}
