import { isObject } from '@open-spaced-repetition/srs-kit/schema'
import * as z from 'zod/mini'

/** The fields of an object, or none. */
export const fields = (value: unknown): Record<string, unknown> =>
  isObject(value) ? value : {}

/** A schema over `read`, which returns the output or the issue as a string. */
export const schemaOf = <Input, Output>(
  read: (input: Input) => Output | string,
  prefix = ''
) =>
  z.transform((input: Input, ctx): Output => {
    const result = read(input)
    if (typeof result !== 'string') return result
    ctx.issues.push({ code: 'custom', input, message: prefix + result })
    return z.NEVER
  })
