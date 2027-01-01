/** biome-ignore-all lint/correctness/noUnusedVariables: type-display fixtures read by LanguageService */
import { describe, expect, it } from 'vitest'
import { dateChrono } from '@/chrono/presets/date/chrono.js'
import { reviewedDateChrono } from '@/chrono/reviewed-date.test.js'
import { defineModel } from '@/model/model.js'
import { SM2Model } from '@/model/sm2.test.js'
import { SM2MemoryModel } from '@/model/sm2-memory.test.js'
import { defineScheduler } from './define-scheduler.js'
import { config } from './scheduler.test.js'

const model = SM2MemoryModel
const core = defineScheduler({ model, chrono: reviewedDateChrono }).create({
  config: config,
})

// Two solving models, one of them picked at runtime.
const otherModel = defineModel({
  name: 'sm2-other',
  schema: SM2Model.schema,
  defaultValue: SM2Model.defaultValue,
  create: SM2Model.create,
})
const eitherCore = defineScheduler({
  model: config.weights.length > 0 ? SM2Model : otherModel,
  chrono: dateChrono,
}).create({ config })

const SELF = 'src/scheduler/model-next-interval.type-display.spec.ts'

describe('memory model type display', () => {
  const service = getTypeDisplayService()

  it('names the memory model, its core and its scheduler', () => {
    expect(quickInfoAt(service, SELF, 'const model')).toBe(
      `const model: MemoryModel<{
    readonly name: "sm2-memory";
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
}>`
    )
    expect(quickInfoAt(service, SELF, 'const core')).toBe(
      `const core: MemorySchedulerCore<{
    readonly config: {
        readonly weights: readonly number[];
        readonly fractionalDays: boolean;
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
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
        };
        readonly output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            lastReviewAt: Date | null;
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
}, MemoryModelCore<{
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

  it('shows one scheduler for a model picked at runtime', () => {
    const hover = quickInfoAt(service, SELF, 'const eitherCore')

    expect(hover.match(/SchedulerCore</g)).toHaveLength(1)
  })
}, 60_000)
