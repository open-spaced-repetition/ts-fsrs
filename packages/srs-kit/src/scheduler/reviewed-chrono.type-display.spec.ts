/** biome-ignore-all lint/correctness/noUnusedVariables: type-display fixtures read by LanguageService */
import { describe, expect, it } from 'vitest'
import { reviewedDateChrono } from '@/chrono/reviewed-date.test.js'
import { schedulerStatsMiddleware } from '@/middleware/stats/index.js'
import { SM2Model } from '@/model/sm2.test.js'
import { Rating } from '@/primitives/index.js'
import { defineScheduler } from './define-scheduler.js'
import { config } from './scheduler.test.js'

const now = new Date('2026-03-01T08:00:00.000Z')

// Without middleware: the card the stats fields are added to.
const reviewedNewCard = defineScheduler({
  model: SM2Model,
  chrono: reviewedDateChrono,
})
  .create({ config })
  .newCard({ now })

const reviewedStatsScheduler = defineScheduler({
  model: SM2Model,
  chrono: reviewedDateChrono,
}).use(schedulerStatsMiddleware)
// Read through the definition: hovering the chrono first would list its
// fields ahead of the model's in every hover below.
const reviewedTimeBasis = reviewedStatsScheduler.chronoDef.timeBasis
const reviewedStatsCore = reviewedStatsScheduler.create({ config })
const reviewedStatsNewCard = reviewedStatsCore.newCard({ now })
const reviewedStatsReview = reviewedStatsCore.review({
  card: reviewedStatsNewCard,
  grade: Rating.Good,
  now,
})
const reviewedStatsPreview = reviewedStatsCore.preview({
  card: reviewedStatsNewCard,
  now,
})
const reviewedStatsRolledBack = reviewedStatsCore.rollback(reviewedStatsReview)

const SELF = 'src/scheduler/reviewed-chrono.type-display.spec.ts'

describe('reviewed chrono scheduler type display', () => {
  const service = getTypeDisplayService()
  const hover = (name: string) => quickInfoAt(service, SELF, `const ${name}`)

  // The card and the review result of a scheduler with the stats middleware.
  const statsCard = `{
    interval: number;
    easeFactor: number;
    reviewStep: number;
    lastReviewAt: Date | null;
    reps: number;
    lapses: number;
    state: State;
    scheduleStatus: "new" | "learning" | "review";
}`
  const statsResult = `{
    card: {
        interval: number;
        easeFactor: number;
        reviewStep: number;
        lastReviewAt: Date | null;
        reps: number;
        lapses: number;
        state: State;
        scheduleStatus: "new" | "learning" | "review";
    };
    revlog: {
        interval: number;
        easeFactor: number;
        reviewStep: number;
        reviewTime: Date;
        lastReviewAt: Date | null;
        state: State;
        scheduleStatus: "new" | "learning" | "review";
        rating: Grade;
    };
}`

  it('shows the full scheduler definition with the stats fields', () => {
    expect(hover('reviewedStatsScheduler')).toBe(
      `const reviewedStatsScheduler: CustomScheduler<"sm2", {
    readonly chrono: Date;
    readonly scheduleStatus: "new" | "learning" | "review";
    readonly config: SRSSchema<{
        input: {
            readonly weights: readonly number[];
            readonly fractionalDays?: boolean | undefined;
            readonly clearStatsOnForget?: boolean | undefined;
        };
        output: {
            readonly weights: readonly number[];
            readonly fractionalDays: boolean;
            readonly clearStatsOnForget: boolean;
        };
    }>;
    readonly cardInitInput: SchedulerCardInitSchema<Date>;
    readonly card: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly lastReviewAt: Date | null;
            readonly reps: number;
            readonly lapses: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
        };
        output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            lastReviewAt: Date | null;
            reps: number;
            lapses: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
        };
    }>;
    readonly revlog: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly reviewTime: Date;
            readonly lastReviewAt: Date | null;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
            readonly rating: Grade;
        };
        output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            reviewTime: Date;
            lastReviewAt: Date | null;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
            rating: Grade;
        };
    }>;
}, Model<{
    readonly name: "sm2";
    readonly config: SRSSchema<{
        input: {
            readonly weights: readonly number[];
        };
        output: {
            readonly weights: readonly number[];
        };
    }>;
    readonly memoryState: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
        };
        output: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
        };
    }>;
    readonly algorithm: null;
}>, Chrono<{
    readonly time: SRSSchema<{
        input: Date;
        output: Date;
    }>;
    readonly config: SRSSchema<{
        input: {
            readonly fractionalDays?: boolean | undefined;
        };
        output: {
            readonly fractionalDays: boolean;
        };
    }>;
    readonly fields: {
        readonly card: SRSSchema<{
            input: {
                lastReviewAt?: (Date | null) | undefined;
            };
            output: {
                lastReviewAt: Date | null;
            };
        }>;
        readonly revlog: SRSSchema<{
            input: {
                lastReviewAt?: (Date | null) | undefined;
                reviewTime: Date;
            };
            output: {
                lastReviewAt: Date | null;
                reviewTime: Date;
            };
        }>;
    };
}> & {
    readonly timeBasis: "reviewed";
}>`
    )
  })

  it('shows the time basis the chrono declares', () => {
    expect(hover('reviewedTimeBasis')).toBe(
      'const reviewedTimeBasis: "reviewed"'
    )
  })

  it('shows the full created scheduler core', () => {
    expect(hover('reviewedStatsCore')).toBe(
      `const reviewedStatsCore: SchedulerCore<{
    readonly config: {
        readonly weights: readonly number[];
        readonly fractionalDays: boolean;
        readonly clearStatsOnForget: boolean;
    };
    readonly cardInitInput: {
        readonly now?: Date | undefined;
    };
    readonly card: {
        readonly input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly lastReviewAt: Date | null;
            readonly reps: number;
            readonly lapses: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
        };
        readonly output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            lastReviewAt: Date | null;
            reps: number;
            lapses: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
        };
    };
    readonly revlog: {
        readonly input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly reviewTime: Date;
            readonly lastReviewAt: Date | null;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
            readonly rating: Grade;
        };
        readonly output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            reviewTime: Date;
            lastReviewAt: Date | null;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
            rating: Grade;
        };
    };
    readonly chrono: Date;
    readonly scheduleStatus: "new" | "learning" | "review";
}, ModelCore<{
    readonly config: {
        readonly weights: readonly number[];
    };
    readonly memoryState: {
        readonly interval: number;
        readonly easeFactor: number;
        readonly reviewStep: number;
    };
    readonly algorithm: null;
}>, ChronoCore<Date>>`
    )
  })

  it('shows the full review result, in previews too', () => {
    expect(hover('reviewedStatsReview')).toBe(
      `const reviewedStatsReview: ${statsResult}`
    )
    expect(hover('reviewedStatsPreview')).toBe(
      `const reviewedStatsPreview: PreviewResult<${statsResult}>`
    )
  })

  it.each(['reviewedStatsNewCard', 'reviewedStatsRolledBack'])(
    'shows the same flat card for %s',
    (name) => {
      expect(hover(name)).toBe(`const ${name}: ${statsCard}`)
    }
  )

  it('shows the card without reps and lapses when no middleware adds them', () => {
    expect(hover('reviewedNewCard')).toBe(
      `const reviewedNewCard: {
    interval: number;
    easeFactor: number;
    reviewStep: number;
    lastReviewAt: Date | null;
    state: State;
    scheduleStatus: "new" | "learning" | "review";
}`
    )
  })
}, 60_000)
