import type { StandardSchemaV1 } from '@vendor/standard-schema.js'

/**
 * Keys owned by the scheduler inputs (`review`, `preview`, `nextInterval`,
 * forward history items) and by `ctx.input`. Review input fields cannot
 * define them.
 */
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
 * Schema of the extra fields a model or middleware reads from scheduler inputs.
 * It receives the whole input object and returns only its own fields, which
 * must not include a {@link ReviewInputCoreKey}.
 */
export type AnyReviewInputSchema = StandardSchemaV1<
  // biome-ignore lint/suspicious/noExplicitAny: wildcard constraint for generic bounds
  any,
  object & { readonly [Key in ReviewInputCoreKey]?: never }
>
