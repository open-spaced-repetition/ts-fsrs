import { defineSchema, isObject } from '@/schema/index.js'
import { defineChrono } from './define-chrono.js'
import { dateChrono } from './presets/date/chrono.js'

type ReviewedDateCardInput = {
  lastReviewAt?: Date | null
}

type ReviewedDateCard = {
  lastReviewAt: Date | null
}

type ReviewedDateRevlogInput = {
  lastReviewAt?: Date | null
  reviewTime: Date
}

type ReviewedDateRevlog = {
  lastReviewAt: Date | null
  reviewTime: Date
}

const invalidFields = () => ({
  issues: [{ message: 'Expected valid reviewed Date fields' }],
})
const isDate = (value: unknown): value is Date =>
  dateChrono.schema.time.safeParse(value).success

const cardSchema = defineSchema<ReviewedDateCardInput, ReviewedDateCard>(
  (value) => {
    if (!isObject(value)) return invalidFields()
    const { lastReviewAt } = value
    if (lastReviewAt === undefined || lastReviewAt === null) {
      return { value: { lastReviewAt: null } }
    }
    return isDate(lastReviewAt) ? { value: { lastReviewAt } } : invalidFields()
  }
)

const revlogSchema = defineSchema<ReviewedDateRevlogInput, ReviewedDateRevlog>(
  (value) => {
    const card = cardSchema['~standard'].validate(value)
    if (card.issues) return card
    const { reviewTime } = value as { reviewTime?: unknown }
    return isDate(reviewTime)
      ? { value: { lastReviewAt: card.value.lastReviewAt, reviewTime } }
      : invalidFields()
  }
)

/**
 * A user-defined chronology with a `reviewed` time basis: cards keep only
 * when they were last reviewed, so the scheduler solves no interval.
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
