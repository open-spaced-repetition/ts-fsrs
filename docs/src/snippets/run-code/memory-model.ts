import {
  dateChrono,
  defineChrono,
  defineModel,
  defineScheduler,
  Rating,
} from 'ts-fsrs'
import { FSRS7_DEFAULT_WEIGHTS, FSRS7Model } from 'ts-fsrs/models/fsrs-7'
import { z } from 'zod'

// The memory of FSRS-7: `create` returns no nextInterval.
const FSRS7MemoryModel = defineModel({
  name: 'fsrs-7-memory',
  schema: FSRS7Model.schema,
  defaultValue: FSRS7Model.defaultValue,
  create(ctx) {
    const { config, bounds, algorithm, step, forgettingCurve, forward } =
      FSRS7Model.create(ctx)
    return { config, bounds, algorithm, step, forgettingCurve, forward }
  },
})

// A Chrono with a reviewed time basis schedules nothing, so memory is enough.
const lastReviewAt = z.date().nullable().default(null)
const reviewedDateChrono = defineChrono({
  timeBasis: 'reviewed',
  schema: {
    config: dateChrono.schema.config,
    time: dateChrono.schema.time,
    card: z.object({ lastReviewAt }),
    revlog: z.object({ lastReviewAt, reviewTime: z.date() }),
  },
  normalize(value) {
    return 'card' in value
      ? {
          value: {
            previous: value.card.lastReviewAt ?? null,
            current: value.time,
          },
        }
      : {
          value: {
            previous: value.revlog.lastReviewAt ?? null,
            current: value.revlog.reviewTime,
          },
        }
  },
  defaultValue: {
    card: ({ previous }) => ({ lastReviewAt: previous ?? null }),
    revlog: ({ time, previous }) => ({
      lastReviewAt: previous?.previous ?? null,
      reviewTime: time,
    }),
  },
  create: dateChrono.create,
})

const config = { weights: FSRS7_DEFAULT_WEIGHTS, fractionalDays: true }
const scheduler = defineScheduler({
  model: FSRS7MemoryModel,
  chrono: reviewedDateChrono,
}).create({ config })

const day = (date: number) => new Date(Date.UTC(2026, 0, date, 9))
const first = scheduler.review({
  card: scheduler.newCard({ now: day(1) }),
  grade: Rating.Good,
  now: day(1),
})
const second = scheduler.review({
  card: first.card,
  grade: Rating.Good,
  now: day(8),
})

// dateChrono schedules a due time, which needs nextInterval.
let rejected = ''
try {
  const scheduled = { model: FSRS7MemoryModel, chrono: dateChrono }
  // @ts-expect-error a MemoryModel needs a Chrono with a reviewed time basis
  defineScheduler(scheduled).create({ config })
} catch (error) {
  rejected = String(error)
}

console.log(
  JSON.stringify(
    {
      hasNextInterval: {
        scheduler: 'nextInterval' in scheduler,
        model: 'nextInterval' in scheduler.model,
      },
      stability: [first.card.stability, second.card.stability].map((value) =>
        value.toFixed(4)
      ),
      retrievabilityOnDay15: scheduler.model
        .forgettingCurve(second.card, 7)
        .toFixed(3),
      rolledBack: scheduler.rollback(second).lastReviewAt,
      rejected,
    },
    null,
    2
  )
)
