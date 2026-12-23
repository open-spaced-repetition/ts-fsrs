import { dateChrono, defineChrono } from 'ts-fsrs'
import { z } from 'zod'

const lastReviewAt = z.date().nullable().default(null)
const cardSchema = z.object({ lastReviewAt })
const revlogSchema = z.object({ lastReviewAt, reviewTime: z.date() })

/**
 * A chronology an application defines itself, from public ts-fsrs exports
 * only: cards keep when they were last reviewed and no interval is solved.
 */
export const reviewedDateChrono = defineChrono({
  timeBasis: 'reviewed',
  schema: {
    config: dateChrono.schema.config,
    time: dateChrono.schema.time,
    card: cardSchema,
    revlog: revlogSchema,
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
    card({ previous }) {
      return { lastReviewAt: previous ?? null }
    },
    revlog({ time, previous }) {
      return { lastReviewAt: previous?.previous ?? null, reviewTime: time }
    },
  },
  create: dateChrono.create,
})
