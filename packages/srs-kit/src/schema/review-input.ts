import type { StandardSchemaV1 } from '@vendor/standard-schema.js'

/** Keys of scheduler inputs and `ctx.input` that review input cannot define. */
export const reviewInputCoreKeys = Object.freeze([
  'card',
  'grade',
  'now',
  'desiredRetention',
  'rating',
  'reviewTime',
  'elapsedDays',
] as const)

export type ReviewInputCoreKey = (typeof reviewInputCoreKeys)[number]

/**
 * Schema of the extra fields a model or middleware reads from scheduler
 * inputs: it receives the whole input and returns only its own fields.
 */
export type AnyReviewInputSchema = StandardSchemaV1<
  // biome-ignore lint/suspicious/noExplicitAny: wildcard constraint for generic bounds
  any,
  object & { readonly [Key in ReviewInputCoreKey]?: never }
>
