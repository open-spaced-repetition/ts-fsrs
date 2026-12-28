import { describe, expect, expectTypeOf, it } from 'vitest'
import { defineSchema, emptyObjectSchema } from '../schema/index.js'
import {
  type AnyChrono,
  type AnyChronoSchema,
  type ChronoCardOf,
  type ChronoRevlogOf,
  type ChronoSchema,
  type ChronoTimeBasis,
  type ChronoTimeOf,
  defineChrono,
  defineChronoTimeNormalizer,
} from './index.js'
import { numericChrono } from './presets/numeric/chrono.js'

describe('defineChrono', () => {
  it('erases any chrono schema to the runtime schema shape', () => {
    expectTypeOf<AnyChrono['schema']>().toEqualTypeOf<AnyChronoSchema>()
    // biome-ignore lint/suspicious/noExplicitAny: verifies ChronoSchema<any> erasure
    expectTypeOf<ChronoSchema<any>>().toEqualTypeOf<AnyChronoSchema>()
  })

  it('fills omitted schema slots and default values', () => {
    const chrono = defineChrono({
      schema: {
        time: numberSchema,
      },
      normalize(value) {
        return { value: { previous: value.time, current: value.time } }
      },
      create() {
        return {
          now() {
            return 0
          },
          difference(from, to) {
            return to - from
          },
          add(from, days) {
            return from + days
          },
        }
      },
    })

    const instance = chrono.create()
    expect('config' in chrono.schema).toBe(false)
    expect('card' in chrono.schema).toBe(false)
    expect('revlog' in chrono.schema).toBe(false)
    expect(chrono.defaultValue).toEqual({})
    expect(chrono.timeBasis).toBeUndefined()
    expect(instance.now()).toBe(0)
    expect(instance.compare).toBeUndefined()
    expect(instance.difference(3, 3)).toBe(0)
  })

  it.each(['scheduled', 'reviewed'] as const)(
    'keeps a declared %s time basis',
    (timeBasis) => {
      const chrono = defineChrono({
        timeBasis,
        schema: { time: numberSchema },
        normalize(value) {
          return { value: { previous: null, current: value.time } }
        },
        create() {
          return {
            now: () => 0,
            difference: (from, to) => to - from,
            add: (from, days) => from + days,
          }
        },
      })

      expect(chrono.timeBasis).toBe(timeBasis)
      expectTypeOf(chrono.timeBasis).toEqualTypeOf<
        ChronoTimeBasis | undefined
      >()
    }
  )

  it('types a literal reviewed time basis', () => {
    const schema = { time: numericChrono.schema.time }
    const rest = {
      schema,
      normalize: numericChrono.normalize,
      create: numericChrono.create,
    }
    const reviewed = defineChrono({ ...rest, timeBasis: 'reviewed' })
    const scheduled = defineChrono({ ...rest, timeBasis: 'scheduled' })
    // An explicit schema infers no literal, and still takes a time basis.
    const explicit = defineChrono<typeof schema>({
      ...rest,
      timeBasis: 'reviewed',
    })

    expectTypeOf(reviewed.timeBasis).toEqualTypeOf<'reviewed'>()
    expectTypeOf(scheduled.timeBasis).toEqualTypeOf<
      ChronoTimeBasis | undefined
    >()
    expectTypeOf(explicit).toEqualTypeOf(scheduled)
    expect(explicit.timeBasis).toBe('reviewed')
  })

  it('preserves schema and context inference', () => {
    const chrono = defineChrono({
      schema: {
        config: emptyObjectSchema,
        card: numberCardSchema,
        revlog: revlogSchema,
        time: numberSchema,
      },
      normalize(value) {
        if ('revlog' in value) {
          expectTypeOf(value.revlog).toEqualTypeOf<
            Readonly<{
              readonly elapsedDays: number
            }>
          >()

          return {
            value: {
              previous: value.revlog.elapsedDays,
              current: value.revlog.elapsedDays,
            },
          }
        }

        expectTypeOf(value).toEqualTypeOf<{
          readonly card: Readonly<{
            readonly previous: number | null
            readonly current: number
          }>
          readonly time: number
        }>()

        return {
          value: {
            previous: value.card.previous ?? value.time,
            current: value.time,
          },
        }
      },
      defaultValue: {
        card({ config, previous, time }) {
          expectTypeOf(config).toEqualTypeOf<Readonly<Record<string, never>>>()
          expectTypeOf(previous).toEqualTypeOf<number | null | undefined>()
          expectTypeOf(time).toEqualTypeOf<number>()

          return {
            previous: previous ?? null,
            current: time,
          }
        },
        revlog({ previous, time }) {
          expectTypeOf(previous).toEqualTypeOf<
            | Readonly<{
                readonly previous: number | null
                readonly current: number
              }>
            | undefined
          >()
          return {
            elapsedDays: previous ? time - previous.current : 0,
          }
        },
      },
      create() {
        return {
          now() {
            return 0
          },
          difference(from, to) {
            return to - from
          },
          add(from, days) {
            return from + days
          },
        }
      },
    })

    expectTypeOf<ChronoTimeOf<typeof chrono>>().toEqualTypeOf<number>()
    expectTypeOf<ChronoCardOf<typeof chrono>>().toEqualTypeOf<{
      readonly previous: number | null
      readonly current: number
    }>()
    expectTypeOf<ChronoRevlogOf<typeof chrono>>().toEqualTypeOf<{
      readonly elapsedDays: number
    }>()
    expectTypeOf(chrono.create().now).toEqualTypeOf<() => number>()
    expectTypeOf(chrono.schema.config).toEqualTypeOf<typeof emptyObjectSchema>()
    expectTypeOf(chrono.schema.time).toEqualTypeOf<typeof numberSchema>()
    expectTypeOf(chrono.schema.card).toEqualTypeOf<typeof numberCardSchema>()
    expectTypeOf(chrono.schema.revlog).toEqualTypeOf<typeof revlogSchema>()
  })

  it('accepts a time normalizer schema directly', () => {
    const chrono = defineChrono({
      schema: {
        card: numberCardSchema,
        time: numberSchema,
      },
      normalize: numberTimeNormalizer,
      create() {
        return {
          now() {
            return 0
          },
          difference(from, to) {
            return to - from
          },
          add(from, days) {
            return from + days
          },
        }
      },
    })

    expect(chrono.normalize).toBe(numberTimeNormalizer)
  })

  it('types normalizer card as schema input', () => {
    const chrono = defineChrono({
      schema: {
        card: normalizedCardSchema,
        time: numberSchema,
      },
      normalize(value) {
        expectTypeOf(value.card).toEqualTypeOf<
          Readonly<{
            readonly previous: number | null
          }>
        >()

        return {
          value: {
            previous: value.card.previous ?? value.time,
            current: value.time,
          },
        }
      },
      create() {
        return {
          now() {
            return 0
          },
          difference(from, to) {
            return to - from
          },
          add(from, days) {
            return from + days
          },
        }
      },
    })

    expectTypeOf<ChronoCardOf<typeof chrono>>().toEqualTypeOf<{
      readonly previous: number
    }>()
  })

  it('types normalizer revlog as schema input', () => {
    defineChrono({
      schema: {
        revlog: revlogSchema,
        time: numberSchema,
      },
      normalize(value) {
        if ('revlog' in value) {
          expectTypeOf(value.revlog).toEqualTypeOf<
            Readonly<{
              readonly elapsedDays: number
            }>
          >()

          return {
            value: {
              previous: value.revlog.elapsedDays,
              current: value.revlog.elapsedDays,
            },
          }
        }

        return {
          value: {
            previous: value.time,
            current: value.time,
          },
        }
      },
      create() {
        return {
          now() {
            return 0
          },
          difference(from, to) {
            return to - from
          },
          add(from, days) {
            return from + days
          },
        }
      },
    })
  })

  it('preserves card presence in time normalizer helpers', () => {
    defineChronoTimeNormalizer<{
      readonly card: {
        readonly previous: number | null
        readonly current: number
      }
      readonly time: number
    }>((value) => {
      expectTypeOf(value.card).toEqualTypeOf<
        Readonly<{
          readonly previous: number | null
          readonly current: number
        }>
      >()

      return {
        value: {
          previous: value.card.previous ?? value.time,
          current: value.time,
        },
      }
    })

    defineChronoTimeNormalizer<{
      readonly time: number
      readonly revlog: {
        readonly elapsedDays: number
      }
    }>((value) => {
      if ('revlog' in value) {
        expectTypeOf(value.revlog).toEqualTypeOf<
          Readonly<{
            readonly elapsedDays: number
          }>
        >()

        return {
          value: {
            previous: value.revlog.elapsedDays,
            current: value.revlog.elapsedDays,
          },
        }
      }

      return { value: { previous: 0, current: value.time } }
    })

    defineChronoTimeNormalizer<{
      readonly time: number
    }>((value) => {
      expectTypeOf(value).toEqualTypeOf<{ readonly time: number }>()

      return { value: { previous: 0, current: value.time } }
    })
  })
})

const numberSchema = defineSchema<number>((value) =>
  typeof value === 'number' && Number.isFinite(value)
    ? { value }
    : { issues: [{ message: 'Expected finite number' }] }
)

const numberCardSchema = defineSchema<{
  readonly previous: number | null
  readonly current: number
}>((value) => {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('previous' in value) ||
    !('current' in value)
  ) {
    return { issues: [{ message: 'Expected number normalization fields' }] }
  }

  const { previous, current } = value
  if (
    previous !== null &&
    (typeof previous !== 'number' || !Number.isFinite(previous))
  ) {
    return { issues: [{ message: 'Expected valid previous' }] }
  }
  if (typeof current !== 'number' || !Number.isFinite(current)) {
    return { issues: [{ message: 'Expected valid current' }] }
  }

  return { value: { previous, current } }
})

const normalizedCardSchema = defineSchema<
  { readonly previous: number | null },
  { readonly previous: number }
>((value) => {
  if (typeof value !== 'object' || value === null || !('previous' in value)) {
    return { issues: [{ message: 'Expected normalized card fields' }] }
  }

  const { previous } = value
  if (
    previous !== null &&
    (typeof previous !== 'number' || !Number.isFinite(previous))
  ) {
    return { issues: [{ message: 'Expected valid previous' }] }
  }

  return { value: { previous: previous ?? 0 } }
})

const numberTimeNormalizer = defineSchema<
  {
    readonly card: Readonly<{
      readonly previous: number | null
      readonly current: number
    }>
    readonly time: number
  },
  {
    readonly previous: number
    readonly current: number
  }
>((value) => {
  if (typeof value !== 'object' || value === null || !('card' in value)) {
    return { issues: [{ message: 'Expected number normalization input' }] }
  }

  const card = numberCardSchema['~standard'].validate(value.card)
  if (card.issues) {
    return card
  }
  if (!('time' in value) || typeof value.time !== 'number') {
    return { issues: [{ message: 'Expected valid time' }] }
  }

  return {
    value: { previous: card.value.previous ?? value.time, current: value.time },
  }
})

const revlogSchema = defineSchema<{ readonly elapsedDays: number }>((value) => {
  if (
    typeof value === 'object' &&
    value !== null &&
    'elapsedDays' in value &&
    typeof value.elapsedDays === 'number' &&
    Number.isFinite(value.elapsedDays)
  ) {
    return { value: { elapsedDays: value.elapsedDays } }
  }

  return { issues: [{ message: 'Expected revlog fields' }] }
})
