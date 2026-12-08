import { defineSchema, isObject } from '@/schema/index.js'
import type { ModelReviewInput } from './model.js'
import { defineModel } from './model.js'
import { SM2SixGradeModel, sm2SixGradeScale } from './sm2-six-grade.test.js'

/** Prior reviews of the same user, supplied by the application. */
export type ReviewHistory = readonly {
  readonly rating: number
  readonly elapsedDays: number
}[]

export interface HistoryReviewInput {
  readonly history: ReviewHistory
}

/** Picks `history` from a review, preview or interval input. */
export const historyReviewInputSchema = defineSchema<HistoryReviewInput>(
  (value) =>
    isObject(value) && Array.isArray(value.history)
      ? { value: { history: value.history } }
      : { issues: [{ message: 'Expected review history' }] }
)

/** Ease factor lost per lapse (rating below 3) in the review history. */
export const HISTORY_LAPSE_PENALTY = 0.1

/** Six-grade SM-2 whose `step` lowers the ease factor per past lapse. */
export const SM2SixGradeHistoryModel = defineModel({
  name: 'sm2-six-grade-history',
  ratings: sm2SixGradeScale,
  schema: {
    config: SM2SixGradeModel.schema.config,
    memoryState: SM2SixGradeModel.schema.memoryState,
    reviewInput: historyReviewInputSchema,
  },
  defaultValue: SM2SixGradeModel.defaultValue,
  create(ctx) {
    const core = SM2SixGradeModel.create(ctx)
    const step = (
      input: Parameters<typeof core.step>[0] &
        ModelReviewInput<HistoryReviewInput>
    ) => {
      const state = core.step(input)
      const lapses = input.reviewInput.history.filter(
        (entry) => entry.rating < 3
      ).length
      return {
        ...state,
        easeFactor: Math.max(
          1.3,
          state.easeFactor - HISTORY_LAPSE_PENALTY * lapses
        ),
      }
    }
    return {
      ...core,
      step,
      forward({ history, initialState }) {
        const states: ReturnType<typeof step>[] = []
        let memoryState = initialState ?? null
        for (const review of history) {
          memoryState = step({
            memoryState,
            rating: review.rating,
            elapsedDays: review.deltaT,
            reviewInput: review.reviewInput,
          })
          states.push(memoryState)
        }
        return states
      },
    }
  },
})
