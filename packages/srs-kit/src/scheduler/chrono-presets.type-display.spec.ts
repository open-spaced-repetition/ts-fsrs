/** biome-ignore-all lint/correctness/noUnusedVariables: type-display fixtures read by LanguageService */
import { describe, expect, it } from 'vitest'
import { dateChrono } from '@/chrono/presets/date/chrono.js'
import { temporalInstantChrono } from '@/chrono/presets/temporal-instant/chrono.js'
import { SM2Model } from '@/model/sm2.test.js'
import { Rating } from '@/primitives/index.js'
import { defineScheduler } from './define-scheduler.js'
import { config } from './scheduler.test.js'

const dateNow = new Date('2026-03-01T08:00:00.000Z')
const instantNow = Temporal.Instant.from('2026-03-01T08:00:00.000Z')

const dateCore = defineScheduler({
  model: SM2Model,
  chrono: dateChrono,
}).create({ config })
const dateConfig = dateCore.config
const dateClock = dateCore.chrono
const dateNewCard = dateCore.newCard
const dateReview = dateCore.review({
  card: dateCore.newCard({ now: dateNow }),
  grade: Rating.Good,
  now: dateNow,
})
const datePreview = dateCore.preview({ card: dateReview.card, now: dateNow })
const dateRolledBack = dateCore.rollback(dateReview)

const temporalCore = defineScheduler({
  model: SM2Model,
  chrono: temporalInstantChrono,
}).create({ config: { ...config, timezone: 'UTC' } })
const temporalConfig = temporalCore.config
const temporalClock = temporalCore.chrono
const temporalNewCard = temporalCore.newCard
const temporalReview = temporalCore.review({
  card: temporalCore.newCard({ now: instantNow }),
  grade: Rating.Good,
  now: instantNow,
})
const temporalPreview = temporalCore.preview({
  card: temporalReview.card,
  now: instantNow,
})
const temporalRolledBack = temporalCore.rollback(temporalReview)

const SELF = 'src/scheduler/chrono-presets.type-display.spec.ts'

describe('chrono preset scheduler type display', () => {
  const service = getTypeDisplayService()
  const hover = (name: string) => quickInfoAt(service, SELF, `const ${name}`)

  // Date and Temporal schedulers show the same fields; only the time type differs.
  const card = (time: string) => `{
    interval: number;
    easeFactor: number;
    reviewStep: number;
    dueAt: ${time};
    lastReviewAt: ${time} | null;
    state: State;
    scheduleStatus: "new" | "learning" | "review";
}`
  const result = (time: string) => `{
    card: {
        interval: number;
        easeFactor: number;
        reviewStep: number;
        dueAt: ${time};
        lastReviewAt: ${time} | null;
        state: State;
        scheduleStatus: "new" | "learning" | "review";
    };
    revlog: {
        interval: number;
        easeFactor: number;
        reviewStep: number;
        dueAt: ${time};
        lastReviewAt: ${time} | null;
        reviewTime: ${time};
        state: State;
        scheduleStatus: "new" | "learning" | "review";
        rating: Grade;
    };
}`

  describe.each([
    { preset: 'date', time: 'Date' },
    { preset: 'temporal', time: 'Temporal.Instant' },
  ])('$preset preset', ({ preset, time }) => {
    it('shows its time type on the clock and in the newCard options', () => {
      expect(hover(`${preset}Clock`)).toBe(
        `const ${preset}Clock: ChronoCore<${time}>`
      )
      expect(hover(`${preset}NewCard`)).toBe(
        `const ${preset}NewCard: (options?: {
    readonly now?: ${time} | undefined;
} | undefined) => ${card(time)}`
      )
    })

    it('shows the full review result, in previews too', () => {
      expect(hover(`${preset}Review`)).toBe(
        `const ${preset}Review: ${result(time)}`
      )
      expect(hover(`${preset}Preview`)).toBe(
        `const ${preset}Preview: PreviewResult<${result(time)}>`
      )
    })

    it('shows the same flat card after rollback', () => {
      expect(hover(`${preset}RolledBack`)).toBe(
        `const ${preset}RolledBack: ${card(time)}`
      )
    })
  })

  it('shows the config each preset adds to the scheduler', () => {
    expect(hover('dateConfig')).toBe(
      `const dateConfig: Readonly<{
    readonly weights: readonly number[];
    readonly fractionalDays: boolean;
}>`
    )
    expect(hover('temporalConfig')).toBe(
      `const temporalConfig: Readonly<{
    readonly weights: readonly number[];
    readonly timezone: string;
    readonly fractionalDays: boolean;
}>`
    )
  })
}, 60_000)
