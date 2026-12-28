import { describe, expect, it } from 'vitest'
import { createEmptyCard } from '@/legacy/default.js'
import { fsrs } from '@/legacy/fsrs.js'
import { type Card, Rating, State } from '@/legacy/models.js'

const DAY = 24 * 60 * 60 * 1000
const start = new Date('2026-01-01T00:00:00.000Z')

describe('legacy maximum_interval', () => {
  it.each([false, true])(
    'caps a card that graduates with enable_fuzz=%s',
    (enable_fuzz) => {
      const scheduler = fsrs({ enable_fuzz, maximum_interval: 5 })
      const { card } = scheduler.next(
        createEmptyCard(start),
        start,
        Rating.Easy
      )

      expect(card.state).toBe(State.Review)
      expect(card.stability).toBeGreaterThan(5)
      expect(card.scheduled_days).toBeLessThanOrEqual(5)
      expect(card.due.getTime() - start.getTime()).toBe(
        card.scheduled_days * DAY
      )
    }
  )

  it.each([true, false])(
    'keeps fuzzed reviews near the maximum with enable_short_term=%s',
    (enable_short_term) => {
      const scheduler = fsrs({
        enable_fuzz: true,
        enable_short_term,
        maximum_interval: 365,
      })

      // The review time seeds the fuzz, so each minute draws a new interval.
      for (let minute = 0; minute < 200; minute++) {
        const now = new Date(start.getTime() + minute * 60_000)
        const card: Card = {
          ...createEmptyCard(start),
          state: State.Review,
          stability: 3_000,
          difficulty: 5,
          reps: 8,
          last_review: new Date(now.getTime() - 365 * DAY),
        }
        const { scheduled_days } = scheduler.next(card, now, Rating.Good).card

        expect(scheduled_days).toBeGreaterThanOrEqual(345)
        expect(scheduled_days).toBeLessThanOrEqual(365)
      }
    }
  )
})
