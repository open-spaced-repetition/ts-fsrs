import {
  dateChrono,
  defineChrono,
  defineScheduler,
  Rating,
  schedulerStatsMiddleware,
} from 'ts-fsrs'
import { FSRS7_DEFAULT_WEIGHTS, FSRS7Model } from 'ts-fsrs/models/fsrs-7'
import { z } from 'zod'

// Cards keep only the time of their last review; there is no dueAt.
const lastReviewAt = z.date().nullable().default(null)

const reviewedDateChrono = defineChrono({
  // The times written are review times, so a review solves no interval.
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
    // `time` is the time of the event; `previous` is the review being stored.
    card: ({ previous }) => ({ lastReviewAt: previous ?? null }),
    revlog: ({ time, previous }) => ({
      lastReviewAt: previous?.previous ?? null,
      reviewTime: time,
    }),
  },
  create: dateChrono.create,
})

const scheduler = defineScheduler({
  model: FSRS7Model,
  chrono: reviewedDateChrono,
})
  .use(schedulerStatsMiddleware)
  .create({ config: { weights: FSRS7_DEFAULT_WEIGHTS, fractionalDays: true } })

const day = (date: number) => new Date(Date.UTC(2026, 0, date, 9))
const newCard = scheduler.newCard({ now: day(1) })
const first = scheduler.review({
  card: newCard,
  grade: Rating.Good,
  now: day(1),
})

// Without dueAt, decide what to review from the current retrievability.
function retrievability(now: Date) {
  const { model, chrono } = scheduler
  const elapsedDays = chrono.difference(day(1), now)
  return model.forgettingCurve(first.card, elapsedDays).toFixed(3)
}

const second = scheduler.review({
  card: first.card,
  grade: Rating.Good,
  now: day(8),
})

console.log(
  JSON.stringify(
    {
      newCard: { lastReviewAt: newCard.lastReviewAt },
      retrievability: {
        day4: retrievability(day(4)),
        day8: retrievability(day(8)),
      },
      card: {
        lastReviewAt: second.card.lastReviewAt,
        reps: second.card.reps,
        hasDueAt: 'dueAt' in second.card,
      },
      revlog: {
        lastReviewAt: second.revlog.lastReviewAt,
        reviewTime: second.revlog.reviewTime,
      },
      rolledBack: { lastReviewAt: scheduler.rollback(second).lastReviewAt },
    },
    null,
    2
  )
)
