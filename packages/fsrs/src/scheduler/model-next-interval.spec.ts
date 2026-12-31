import {
  SRSOperationError,
  SRSSchemaError,
} from '@open-spaced-repetition/srs-kit'
import {
  type AnyChrono,
  type AnyMemorySchedulerCore,
  type AnyModel,
  type AnyModelCore,
  type CustomScheduler,
  dateChrono,
  defineMiddleware,
  defineModel,
  defineScheduler,
  Rating,
  type SchedulerCore,
} from 'ts-fsrs'
import { schedulerStatsMiddleware } from 'ts-fsrs/middlewares'
import { FSRS7_DEFAULT_WEIGHTS, FSRS7Model } from 'ts-fsrs/models/fsrs-7'
import { Reschedule } from 'ts-fsrs/reschedule'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { reviewedDateChrono } from './reviewed-chrono.test-utils.js'

const DAY = 86_400_000
const START = new Date('2026-03-01T08:00:00.000Z')
const HISTORY = [
  Rating.Good,
  Rating.Hard,
  Rating.Easy,
  Rating.Again,
  Rating.Good,
].map((rating, index) => ({
  rating,
  reviewTime: new Date(START.getTime() + index * 1.5 * DAY),
}))

/**
 * The memory of FSRS-7 as an application would define it for a reviewed
 * chrono, from public ts-fsrs exports only: its cores have no `nextInterval`.
 */
const FSRS7MemoryModel = defineModel({
  name: 'fsrs-7-memory',
  schema: FSRS7Model.schema,
  defaultValue: FSRS7Model.defaultValue,
  create(ctx) {
    const { nextInterval: _, ...core } = FSRS7Model.create(ctx)
    return core
  },
})

const config = { weights: FSRS7_DEFAULT_WEIGHTS, fractionalDays: true }
const memory = defineScheduler({
  model: FSRS7MemoryModel,
  chrono: reviewedDateChrono,
}).use(schedulerStatsMiddleware)

describe('FSRS-7 defined as a memory model', () => {
  it('reviews and reschedules like FSRS-7 on a reviewed chrono', () => {
    const scheduler = memory.create({ config })
    const solving = defineScheduler({
      model: FSRS7Model,
      chrono: reviewedDateChrono,
    })
      .use(schedulerStatsMiddleware)
      .create({ config })
    const results = []
    let card = scheduler.newCard({ now: START })

    for (const { rating: grade, reviewTime: now } of HISTORY) {
      const result = scheduler.review({ card, grade, now })

      expect(result).toEqual(solving.review({ card, grade, now }))
      expect(scheduler.rollback(result)).toEqual(card)
      results.push(result)
      card = result.card
    }

    expect(card).toMatchObject({ reps: 5, lapses: 1 })
    const rescheduled = new Reschedule(scheduler).reschedule({
      history: HISTORY.toReversed(),
    })
    expect(rescheduled.results).toEqual(results)
    expect(rescheduled.card).toEqual(card)
  })

  it('has no nextInterval and needs a reviewed chrono', () => {
    const scheduler = memory.create({ config })

    expect('nextInterval' in scheduler).toBe(false)
    expect('nextInterval' in scheduler.model).toBe(false)
    expectTypeOf(scheduler).not.toHaveProperty('nextInterval')
    // @ts-expect-error the scheduler of such a model has no interval query
    expect(scheduler.nextInterval).toBeUndefined()
    // @ts-expect-error a core without nextInterval is not an AnyModelCore
    const core: AnyModelCore = scheduler.model
    expect(core).toBe(scheduler.model)

    const scheduled = { model: FSRS7MemoryModel, chrono: dateChrono }
    // @ts-expect-error a model without nextInterval needs a reviewed time basis
    const create = () => defineScheduler(scheduled).create({ config })
    expect(create).toThrow(SRSOperationError)
    expect(create).not.toThrow(SRSSchemaError)
    expect(create).toThrow(
      'Model fsrs-7-memory defines no nextInterval, which a chrono with a scheduled time basis needs'
    )
  })

  it('takes any scheduler into Reschedule', () => {
    const deck = z.object({ deck: z.string() })
    const withDeck = defineMiddleware({
      name: 'test.deck',
      schema: { cardInitInput: deck, card: deck },
      defaultValue: { card: (ctx) => ({ deck: ctx.input.deck }) },
      handlers: {
        review(ctx, next) {
          next()
          ctx.result.card.deck = ctx.input.card.deck
        },
      },
    })
    const scheduler = memory.use(withDeck).create({ config })
    const solving = defineScheduler({ model: FSRS7Model, chrono: dateChrono })
      .use(withDeck)
      .create({ config })
    const wrap = <S extends AnyMemorySchedulerCore>(core: S) =>
      new Reschedule(core)
    const wrapModel = <M extends AnyModel>(
      // biome-ignore lint/suspicious/noExplicitAny: any scheduler env
      definition: CustomScheduler<string, any, M, AnyChrono>
    ) =>
      // biome-ignore lint/suspicious/noExplicitAny: any scheduler env
      new Reschedule<SchedulerCore<any, ReturnType<M['create']>>>(
        definition.create({ config })
      )
    const initialCard = scheduler.newCard({ deck: 'verbs', now: START })

    // Neither the model's kind nor required `newCard` options keep one out.
    const rescheduled = wrap(scheduler).reschedule({
      history: HISTORY,
      initialCard,
    })
    const replayed = wrap(solving).replay({ history: HISTORY })
    expectTypeOf(wrap(scheduler)).toEqualTypeOf<Reschedule<typeof scheduler>>()
    expectTypeOf(rescheduled.card).toEqualTypeOf<typeof initialCard>()
    expectTypeOf(replayed.memoryState).toEqualTypeOf<
      ReturnType<typeof solving.model.step>
    >()
    expectTypeOf(wrap(solving).scheduler.nextInterval).toBeFunction()
    // A wrapper generic over the model keeps that model's core.
    expectTypeOf(
      wrapModel(defineScheduler({ model: FSRS7Model, chrono: dateChrono }))
        .scheduler.model
    ).toEqualTypeOf<ReturnType<typeof FSRS7Model.create>>()
    expectTypeOf(wrap(scheduler).scheduler).not.toHaveProperty('nextInterval')
    expect(rescheduled.card).toMatchObject({ deck: 'verbs', reps: 5 })
    expect(replayed.memoryStates).toHaveLength(HISTORY.length)
  })

  it('reads the review input a memory model declares', () => {
    const model = defineModel({
      name: 'gain-memory',
      schema: {
        config: z.object({}),
        memoryState: z.object({ strength: z.number() }),
        reviewInput: z.object({ gain: z.number() }),
      },
      defaultValue: { memoryState: () => ({ strength: 0 }) },
      create: ({ config }) => ({
        config,
        bounds: { sMin: 0, sMax: 100 },
        algorithm: null,
        step: ({ reviewInput }) => ({ strength: reviewInput.gain }),
        forgettingCurve: () => 1,
        forward: ({ history }) =>
          history.map(({ reviewInput }) => ({ strength: reviewInput.gain })),
      }),
    })
    const core = defineScheduler({ model, chrono: reviewedDateChrono }).create({
      config: {},
    })
    const reschedule = new Reschedule(core)
    const card = core.newCard({ now: START })
    const review = { rating: Rating.Good, reviewTime: START }
    const history = [{ ...review, gain: 2 }]

    expectTypeOf(core).toExtend<AnyMemorySchedulerCore>()
    expectTypeOf(core).not.toHaveProperty('nextInterval')
    // The definition keeps the model whose schema replay reads.
    expectTypeOf(core.definition.model).toEqualTypeOf(model)
    expect(
      core.review({ card, grade: Rating.Good, now: START, gain: 2 }).card
    ).toMatchObject({ strength: 2, lastReviewAt: START })
    expect(reschedule.replay({ history }).memoryState).toEqual({ strength: 2 })
    expect(reschedule.reschedule({ history }).card.strength).toBe(2)
    // @ts-expect-error the model requires gain
    expect(() => reschedule.replay({ history: [review] })).toThrow(
      SRSSchemaError
    )
  })

  it('needs the review input of every memory core Reschedule may run', () => {
    const defineWith = <Input extends z.ZodObject>(reviewInput: Input) =>
      defineScheduler({
        model: defineModel({
          ...FSRS7MemoryModel,
          schema: { ...FSRS7MemoryModel.schema, reviewInput },
        }),
        chrono: reviewedDateChrono,
      })
    const gain = defineWith(z.object({ gain: z.number('Expected gain') }))
    const hint = defineWith(z.object({ hint: z.string('Expected hint') }))
    const pick = (withGain: boolean) =>
      new Reschedule((withGain ? gain : hint).create({ config }))
    const gained = HISTORY.map((review) => ({ ...review, gain: 1 }))
    const hinted = HISTORY.map((review) => ({ ...review, hint: 'x' }))
    const history = gained.map((review) => ({ ...review, hint: 'x' }))
    const { memoryState } = new Reschedule(memory.create({ config })).replay({
      history: HISTORY,
    })

    for (const withGain of [true, false]) {
      const picked = pick(withGain)
      expect(picked.replay({ history }).memoryState).toEqual(memoryState)
      expect(picked.reschedule({ history }).card).toMatchObject(memoryState)
    }
    // @ts-expect-error one of the cores requires gain
    expect(() => pick(true).reschedule({ history: hinted })).toThrow(
      'Expected gain'
    )
    // @ts-expect-error one of the cores requires hint
    expect(() => pick(false).reschedule({ history: gained })).toThrow(
      'Expected hint'
    )
    // @ts-expect-error one of the models requires gain
    expect(() => pick(true).replay({ history: hinted })).toThrow(
      'Expected gain'
    )
    // @ts-expect-error one of the models requires hint
    expect(() => pick(false).replay({ history: gained })).toThrow(
      'Expected hint'
    )
  })

  it('takes every rating of a custom scale from any scheduler core', () => {
    const model = defineModel({
      name: 'custom-scale',
      ratings: {
        Fail: { value: 0, lapse: true },
        Good: { value: 4 },
        Perfect: { value: 5 },
      },
      schema: {
        config: z.object({ gain: z.number() }),
        memoryState: z.object({ strength: z.number() }),
      },
      defaultValue: { memoryState: () => ({ strength: 0 }) },
      create: ({ config: { gain } }) => ({
        config: { gain },
        bounds: { sMin: 0, sMax: 100 },
        algorithm: null,
        step: ({ rating }) => ({ strength: rating * gain }),
        forgettingCurve: () => 1,
        forward: ({ history }) =>
          history.map(({ rating }) => ({ strength: rating * gain })),
        nextInterval: ({ strength }) => strength,
      }),
    })
    // Its scale is not in the type, so a rating is any number.
    const replay = (core: AnyMemorySchedulerCore, rating: number) =>
      new Reschedule(core).replay({ history: [{ rating, reviewTime: START }] })
    const core = defineScheduler({ model, chrono: dateChrono }).create({
      config: { gain: 2 },
    })

    expect(replay(core, 5).memoryState).toEqual({ strength: 10 })
    expect(() => replay(core, 9)).toThrow(SRSSchemaError)
  })
})
